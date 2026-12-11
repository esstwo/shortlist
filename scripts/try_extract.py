"""Manually test extraction against live URLs: .venv/bin/python -m scripts.try_extract URL [URL...]"""

import sys
import time

from server.extract import canonical_url, extract

for url in sys.argv[1:]:
    t = time.time()
    r = extract(url)
    print(
        f"[{r.fetch_status:7}] {time.time() - t:4.1f}s {r.store} | ${r.price} | {(r.title or '-')[:55]}\n"
        f"          img: {(r.image_url or '-')[:70]}\n          canonical: {canonical_url(r.final_url)}"
    )
