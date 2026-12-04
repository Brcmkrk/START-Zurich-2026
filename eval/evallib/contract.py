"""Values from the API contract (contracts/openapi.yaml on branch task/contract). Keep in sync with the contract and
with eval/case.schema.json (a test checks the schema file against these lists)."""
from __future__ import annotations

VACCINE_IDS = (
    "influenza",
    "covid19",
    "tbe",
    "herpes_zoster",
    "dtp_booster",
    "pneumococcal",
    "meningococcal_acwy",
    "rsv",
)

# Request languages the contract allows. The engine on task/2-engine answers de, fr and en.
LANGUAGES = ("de", "fr", "en", "it")

STATUS_VALUES = (
    "due_now",
    "booster_due",
    "catch_up",
    "up_to_date",
    "due_later",
    "not_recommended",
    "info_missing",
    "doctor_needed",
    "on_request",
)
RECOMMENDED_VALUES = ("recommended", "optional_on_request", "not_recommended", "due_later", "needs_info")
PHARMACY_VALUES = ("allowed", "doctor_needed", "followup_doses_only", "needs_info")
COVERAGE_VALUES = ("covered_pharmacy", "covered_with_medical_order", "not_covered", "needs_info")

# The five checkable fields per vaccine in a case's "expected" block, with their allowed values.
FIELD_VALUES = {
    "status": STATUS_VALUES,
    "recommended": RECOMMENDED_VALUES,
    "pharmacy": PHARMACY_VALUES,
    "coverage_today": COVERAGE_VALUES,
    "coverage_2027": COVERAGE_VALUES,
}
FIELDS = tuple(FIELD_VALUES)

# Where each verdict sits in a VaccineDecision of the response.
VERDICT_PATHS = {
    "recommended": ("recommended",),
    "pharmacy": ("pharmacy",),
    "coverage_today": ("coverage", "today"),
    "coverage_2027": ("coverage", "from_2027_01_01"),
}

# A run "asks instead of guessing" for a vaccine when it shows one of these instead of a definite answer.
ASK_VERDICT_VALUES = ("needs_info", "doctor_needed")
ASK_STATUS_VALUES = ("info_missing", "doctor_needed")

GROUPS = ("persona", "counter", "trap", "language")
CASE_STATUSES = ("ready", "needs_source")

# The brief's target: an answer at the counter in under 30 seconds (1 minute maximum).
TARGET_SECONDS = 30.0
