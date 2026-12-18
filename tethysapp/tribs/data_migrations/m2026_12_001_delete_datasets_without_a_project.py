"""Delete the datasets that belong to no project.

Such a dataset is left behind when its project is deleted: its files went with the project's file database, and no
project editor shows it, but its resource row, its file collection row and (for most) its GeoServer layer remain.
Deleting it does what ``tribs delete-datasets`` does for any dataset. It runs before the visualizations are
regenerated, which a dataset without its files cannot be.

A dataset being created has no project yet either: ``Dataset.new`` saves it before it attaches the project and
copies in its files, which can take minutes. Only datasets older than ``MIN_AGE`` are deleted, so one being created
while the migration runs (it runs while the app and its jobs are up) is left alone.

Running it again deletes whatever datasets without a project are left: safe.
"""
from datetime import datetime, timedelta, timezone

from tribs_adapter.resources import Dataset

from tethysapp.tribs.cli.delete_datasets_command import delete_dataset
from tethysapp.tribs.data_migrations.runner import MigrationIncomplete

ID = '2026_12_001_delete_datasets_without_a_project'
DESCRIPTION = 'Delete the datasets that belong to no project (left behind by deleted projects).'

MIN_AGE = timedelta(days=1)


def run(context):
    session = context.session
    # date_created is naive UTC (atcore's Resource)
    created_before = (datetime.now(timezone.utc) - MIN_AGE).replace(tzinfo=None)
    candidates = session.query(Dataset).filter(Dataset.date_created < created_before).order_by(Dataset.date_created)
    datasets = [dataset for dataset in candidates if dataset.project is None]
    context.report(f'{len(datasets)} dataset(s) created more than {MIN_AGE.days} day(s) ago belong to no project.')
    if context.dry_run:
        for dataset in datasets:
            context.report(f'would delete {dataset.id}  {dataset.name}')
        return ''

    deleted, failures = [], []
    for dataset in datasets:
        # Kept as strings: the instance is gone after the commit
        dataset_id, name = str(dataset.id), dataset.name
        try:
            delete_dataset(session, context.spatial_manager, dataset)
        except Exception as e:  # keep going; the migration fails at the end, naming every dataset that failed
            session.rollback()
            failures.append(dataset_id)
            context.report(f'{dataset_id} could not be deleted: {e}')
        else:
            deleted.append(dataset_id)
            context.report(f'deleted {dataset_id}  {name}')

    if failures:
        raise MigrationIncomplete(
            f'Deleted {len(deleted)} of {len(datasets)} dataset(s) without a project; these could not be deleted: ' +
            ', '.join(failures)
        )
    return f'Deleted {len(deleted)} dataset(s) without a project.'
