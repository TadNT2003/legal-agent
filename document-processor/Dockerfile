FROM python:3.13-slim

WORKDIR /app

# pdf-inspector/pypdfium2 ship manylinux wheels; libgl/libglib are the usual
# missing pieces for PDF-rendering wheels on a slim base — pulled in
# up front rather than discovered at first-run.
RUN apt-get update && apt-get install -y --no-install-recommends \
    libglib2.0-0 \
    libgl1 \
    curl \
    && rm -rf /var/lib/apt/lists/*

RUN pip install --no-cache-dir uv

COPY requirements.txt .
RUN uv pip install --system --no-cache-dir -r requirements.txt

COPY app ./app

EXPOSE 8000

CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--workers", "1"]
