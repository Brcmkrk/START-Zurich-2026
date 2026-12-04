"""Shared setup for the design checks: the page under test, the test questions and the 'previews loaded' wait.
Each tool still runs on its own (`python tools/<tool>.py [base-url]`): Python puts this folder on sys.path."""
import sys

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://localhost:5179/"
Q = "Guten Tag, ich bin 55 Jahre alt und wohne in Zürich. Kann ich die Impfung gegen Grippe und gegen Gürtelrose bei Ihnen machen?"
Q8 = "Guten Tag, ich bin 70 Jahre alt und wohne in Bern. Welche Impfungen brauche ich?"  # eight vaccines
Q_NO_AGE = "Grüezi, mein Vater hat Diabetes Typ 2 und wohnt in St. Gallen. Er möchte sich gegen Grippe impfen lassen."
PREVIEWS = "document.querySelector('.q-opt .o-n') && !document.querySelector('.q-opt .o-n').textContent.includes('…')"

async def launch(p):
    return await p.chromium.launch(channel="chrome")

async def ready(pg, question=True):
    """Wait for the table, then for the per-answer counts (or for no question at all when question=False)."""
    await pg.wait_for_selector("td[data-key]")
    await pg.wait_for_function(PREVIEWS if question else f"!document.querySelector('.q-opt') || ({PREVIEWS})")
