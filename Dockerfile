FROM python:3.12-slim-bookworm

WORKDIR /app
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 ZHIFREQ_CONTAINER=1 ZHIFREQ_HOST=0.0.0.0
COPY requirements.txt ./
RUN apt-get update \
    && apt-get install -y --no-install-recommends nodejs ca-certificates \
    && apt-get clean && rm -rf /var/lib/apt/lists/* \
    && python -m pip install --no-cache-dir -r requirements.txt \
    && groupadd --gid 1000 zhifreq \
    && useradd --uid 1000 --gid 1000 --create-home zhifreq \
    && install -d -o zhifreq -g zhifreq /app /app/papers /app/my_pack /app/user_data

COPY --chown=zhifreq:zhifreq server.py pack_runtime.py ee_presets.py ee_databases.py bib_ris.py \
    arxiv_ingest.py bilingual_engine.py bilingual_qa.py bilingual_export.py bilingual_pdf.py \
    capstone_export.py dsh_harness.py figure_gallery.py formula_deriver.py radar.py radar_fetch.py \
    skill_checks.py writing_engine.py writing_linter.py LICENSE ./
COPY --chown=zhifreq:zhifreq scripts/ scripts/
COPY --chown=zhifreq:zhifreq web/ web/
COPY --chown=zhifreq:zhifreq skills/ skills/
USER zhifreq
# Build the two synthetic examples from source. No host paper or pack enters the image.
RUN node --version && python -B -X utf8 scripts/manage_pack.py init --papers-dir papers --out starter_pack --name "知频研读"
EXPOSE 8765
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 CMD ["python", "-B", "-c", "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8765/api/health', timeout=3).read()"]
ENTRYPOINT ["python", "-B", "-X", "utf8", "scripts/docker_entry.py"]
