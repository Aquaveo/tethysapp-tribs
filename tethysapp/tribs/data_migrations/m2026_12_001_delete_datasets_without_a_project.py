"""Delete the datasets that belong to no project.

Such a dataset is left behind when its project is deleted: its files went with the project's file database, and no
project editor shows it, but its resource row, its file collection row and (for most) its GeoServer layer remain.
Deleting it does what ``tribs delete-datasets`` does for any dataset. It runs before the visualizations are
regenerated, which a dataset without its files cannot be.

A dataset being created has no project yet either: ``Dataset.new`` saves it before it attaches the project and
copies in its files, which can take minutes. Only datasets older than ``MIN_AGE`` are deleted, so one being created
while the migration runs (it runs while the app and its jobs are up) is left alone.

Running it again deletes whatever datasets without a project are left: safe. It stops between datasets when the
run's time budget is spent. It fails, instead of ending incomplete:

- when GeoServer cannot be used, checked before the first dataset: a layer that cannot be removed does not stop a
  delete, so during an outage every dataset would be deleted and its layer left behind with nothing to find it by;
- when every dataset was tried, some failed and none was deleted: a dataset that cannot be deleted is a bug or a
  database problem, and with nothing deleted there is no sign it is about single datasets.
"""
from datetime import datetime, timedelta, timezone

from tribs_adapter.resources import Dataset

from tethysapp.tribs.cli.delete_datasets_command import delete_dataset
from tethysapp.tribs.data_migrations.runner import MigrationError, MigrationIncomplete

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

    if datasets:
        context.check_geoserver()
    spatial_manager = context.spatial_manager
    deleted, failures, left = [], [], 0
    for position, dataset in enumerate(datasets):
        if context.out_of_time():
            left = len(datasets) - position
            context.report(f'The time budget is spent: {left} dataset(s) are left for the next run.')
            break
        # Kept as strings: the instance is gone after the commit
        dataset_id, name = str(dataset.id), dataset.name
        try:
            delete_dataset(session, spatial_manager, dataset)
        except Exception as e:  # keep going; the migration ends incomplete, naming every dataset that failed
            session.rollback()
            failures.append(dataset_id)
            context.report(f'{dataset_id} could not be deleted: {e}')
        else:
            deleted.append(dataset_id)
            context.report(f'deleted {dataset_id}  {name}')

    if failures and not deleted and not left:
        raise MigrationError(
            f'None of the {len(failures)} dataset(s) without a project could be deleted: ' +
            ', '.join(failures)
        )
    if failures or left:
        message = f'Deleted {len(deleted)} of {len(datasets)} dataset(s) without a project'
        if left:
            message += f'; stopped when the time budget was spent, with {left} left'
        if failures:
            message += '; these could not be deleted: ' + ', '.join(failures)
        raise MigrationIncomplete(message)
    return f'Deleted {len(deleted)} dataset(s) without a project.'
