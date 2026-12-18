"""Data migrations: run-once steps that bring a deployment target's existing data up to date with a release.

Add a migration as a module here named ``m<YYYY>_<MM>_<NNN>_<what>.py`` with ``ID`` (the same text without the
``m``), ``DESCRIPTION`` and ``run(context)``, and append it to ``MIGRATIONS``. ``run`` returns a one-line summary or
raises (``runner.MigrationError`` for a reason written for the operator). It must be safe to run again, also after
failing half way. ``tribs migrate`` runs the pending ones; see ``runner`` for how they are recorded.
"""
from tethysapp.tribs.data_migrations import m2026_12_001_delete_datasets_without_a_project, m2026_12_002_regenerate_viz

# In the order they run. Never reorder or remove one that has been released: deployment targets record them by ID.
MIGRATIONS = [
    m2026_12_001_delete_datasets_without_a_project,
    m2026_12_002_regenerate_viz,
]
