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
