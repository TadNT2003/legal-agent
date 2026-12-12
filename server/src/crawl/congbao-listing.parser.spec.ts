import { parseCongbaoListingPage } from './congbao-listing.parser';

const makeListingHtml = (items: string, totalPageSodo = 265): string => `
<html>
<body>
  <div class="listing">${items}</div>
  <script>var totalPageSodo = ${totalPageSodo};</script>
</body>
</html>`;

const makeItem = (
  citation: string,
  issuedDateRaw: string,
  documentUrl: string,
): string => `
  <div class="item" data-url="${documentUrl}">
    <span>Ký hiệu: ${citation}</span>
    <span>[Ban hành: ${issuedDateRaw}]</span>
  </div>`;

describe('parseCongbaoListingPage', () => {
  it('extracts totalPageCount and every item with a data-url attribute', () => {
    const html = makeListingHtml(
      makeItem(
        '58/2014/NĐ-CP',
        '16/06/2014',
        'https://congbao.chinhphu.vn/van-ban/nghi-dinh-so-58-2014-nd-cp-5062.htm',
      ) +
        makeItem(
          '59/2014/NĐ-CP',
          '16/06/2014',
          'https://congbao.chinhphu.vn/van-ban/nghi-dinh-so-59-2014-nd-cp-5063.htm',
        ),
    );

    const result = parseCongbaoListingPage(html);

    expect(result.totalPageCount).toBe(265);
    expect(result.items).toEqual([
      {
        citation: '58/2014/NĐ-CP',
        issuedDateRaw: '16/06/2014',
        documentUrl:
          'https://congbao.chinhphu.vn/van-ban/nghi-dinh-so-58-2014-nd-cp-5062.htm',
      },
      {
        citation: '59/2014/NĐ-CP',
        issuedDateRaw: '16/06/2014',
        documentUrl:
          'https://congbao.chinhphu.vn/van-ban/nghi-dinh-so-59-2014-nd-cp-5063.htm',
      },
    ]);
  });

  it('skips an item missing either the citation or the issued-date pattern', () => {
    const html = makeListingHtml(`
      <div class="item" data-url="https://congbao.chinhphu.vn/van-ban/incomplete.htm">
        <span>Ký hiệu: 58/2014/NĐ-CP</span>
      </div>`);

    const result = parseCongbaoListingPage(html);

    expect(result.items).toEqual([]);
  });

  it('returns totalPageCount 0 when the JS variable is not present', () => {
    const html = `<html><body>${makeItem('1/2020/QĐ-TTg', '01/01/2020', 'https://congbao.chinhphu.vn/van-ban/x.htm')}</body></html>`;

    const result = parseCongbaoListingPage(html);

    expect(result.totalPageCount).toBe(0);
  });

  it('ignores elements with a data-url attribute but no recognizable text', () => {
    const html = makeListingHtml(
      '<div class="item" data-url="https://congbao.chinhphu.vn/van-ban/x.htm"></div>',
    );

    const result = parseCongbaoListingPage(html);

    expect(result.items).toEqual([]);
  });
});

/**
 * One item of the CURRENT listing layout, trimmed from the live
 * `nghi-dinh-l1` page on 2026-12-12 (SVG icons and the download list
 * removed). `data-url` only sits on the share/copy-link buttons, whose own
 * text no longer contains the labels — the layout change behind
 * law-index-flagged-documents.md §30. The citation is HTML-entity-encoded
 * (`N&#x110;-CP`), as served.
 */
const makeCurrentItem = (
  number: string,
  issuedDateRaw: string,
  slug: string,
): string => `
<div class="item--vb event--btn" data-id="472058">
  <div class="top">
    <span class="kh"><span class="icon"></span> Ký hiệu: ${number}/2026/N&#x110;-CP </span>
    <div class="bc"><div class="list--open">
      <a href="#" class="item-open sendsocial" data-type="facebook" data-url="https://congbao.chinhphu.vn/van-ban/${slug}.htm">Chia sẻ văn bản</a>
      <a href="#" class="item-open" title="copy link" data-atc="copy-link" data-url="https://congbao.chinhphu.vn/van-ban/${slug}.htm"><span class="txtcopy">Copy link chi tiết</span></a>
    </div></div>
  </div>
  <div class="middle">
    <a href="/van-ban/${slug}.htm" class="sapo">Nghị định số ${number}/2026/NĐ-CP sửa đổi, bổ sung một số điều của Nghị định số 33/2025/NĐ-CP</a>
    <div class="share">Được đăng trong: <a href="/cong-bao/597-47625.htm">Công báo số 597 ngày 2026-12-08</a></div>
  </div>
  <div class="bot">
    <span class="days"> [Ban hành: ${issuedDateRaw}] <span>[Hiệu lực: 10/12/2026]</span></span>
    <a href="/van-ban/${slug}.htm#print" class="item coppy"></a>
  </div>
</div>`;

describe('parseCongbaoListingPage — current `.item--vb` layout', () => {
  it('reads each item container, not the data-url buttons (regression: §30 parsed 0 items per page)', () => {
    const html = `<html><body><div class="box--list">${
      makeCurrentItem(
        '429',
        '30/11/2026',
        'nghi-dinh-so-429-2026-nd-cp-472058',
      ) +
      makeCurrentItem('428', '30/11/2026', 'nghi-dinh-so-428-2026-nd-cp-472057')
    }</div><script>var totalPageSodo = 277;</script></body></html>`;

    const result = parseCongbaoListingPage(html);

    expect(result.totalPageCount).toBe(277);
    expect(result.items).toEqual([
      {
        citation: '429/2026/NĐ-CP',
        issuedDateRaw: '30/11/2026',
        documentUrl:
          'https://congbao.chinhphu.vn/van-ban/nghi-dinh-so-429-2026-nd-cp-472058.htm',
      },
      {
        citation: '428/2026/NĐ-CP',
        issuedDateRaw: '30/11/2026',
        documentUrl:
          'https://congbao.chinhphu.vn/van-ban/nghi-dinh-so-428-2026-nd-cp-472057.htm',
      },
    ]);
  });

  it('takes the citation from the Ký hiệu label, not a citation mentioned in the title', () => {
    const result = parseCongbaoListingPage(
      makeCurrentItem('429', '30/11/2026', 'x'),
    );

    expect(result.items[0].citation).toBe('429/2026/NĐ-CP');
    expect(result.items[0].issuedDateRaw).toBe('30/11/2026');
  });

  it("falls back to the item's /van-ban/ link when it has no data-url", () => {
    const html = makeCurrentItem(
      '429',
      '30/11/2026',
      'nghi-dinh-so-429',
    ).replace(/\sdata-url="[^"]*"/g, '');

    const result = parseCongbaoListingPage(html);

    expect(result.items[0].documentUrl).toBe(
      'https://congbao.chinhphu.vn/van-ban/nghi-dinh-so-429.htm',
    );
  });
});
