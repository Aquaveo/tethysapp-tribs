"""Tests for the data migration that deletes datasets without a project
(tethysapp/tribs/data_migrations/m2026_12_001_delete_datasets_without_a_project.py)."""
from datetime import datetime, timedelta, timezone
from unittest import mock

import pytest
from tethysext.atcore.models.file_database import FileCollection
from tribs_adapter.resources import Dataset

from tethysapp.tribs.data_migrations import m2026_12_001_delete_datasets_without_a_project as migration
from tethysapp.tribs.data_migrations.runner import MigrationContext, MigrationError, MigrationIncomplete

from tests.integrated_tests.test_cli.command_session import CommandSession


# Older than the migration's MIN_AGE: a dataset whose project was deleted some time ago
LONG_AGO = datetime.now(timezone.utc).replace(tzinfo=None) - timedelta(days=30)  # naive UTC, as atcore stores it


def _dataset(db_session, name, project=None, with_file_collection=False, date_created=LONG_AGO):
    dataset = Dataset(name=name, description='', date_created=date_created)
    dataset.dataset_type = Dataset.DatasetTypes.RASTER_CONT_ASCII
    dataset.set_attribute('viz', {'type': 'wms', 'url': 'http://localhost:8080/geoserver/wms/'})
    if project is not None:
        dataset.project = project
    if with_file_collection:
        # What a deleted project leaves: the file collection's row, its file database gone
        dataset.file_collection = FileCollection(file_database_id=None)
    db_session.add(dataset)
    db_session.commit()
    return dataset


@pytest.fixture
def make_context(db_connection):
    """The migration's context. Make it after the test's datasets: its session starts a savepoint, and a rollback in
    the migration returns to it, so rows made after it would be undone."""
    sessions = []

    def make(dry_run=False, deadline=None):
        session = CommandSession(db_connection)
        sessions.append(session)
        return MigrationContext(session, lambda: spatial_manager, dry_run=dry_run, deadline=deadline)

    spatial_manager = mock.MagicMock()
    yield make
    for session in sessions:
        session.close()


def _remaining(db_session, *ids):
    db_session.expire_all()
    return [dataset_id for dataset_id in ids if db_session.get(Dataset, dataset_id) is not None]


def test_deletes_the_datasets_without_a_project_and_keeps_the_others(db_session, project, make_context, capsys):
    orphan = _dataset(db_session, 'Left behind', with_file_collection=True)
    file_collection_id = orphan.file_collection.id
    kept = _dataset(db_session, 'In a project', project=project)
    orphan_id, kept_id = orphan.id, kept.id
    context = make_context()

    summary = migration.run(context)

    assert summary.startswith('Deleted ') and summary.endswith(' dataset(s) without a project.')
    assert _remaining(db_session, orphan_id, kept_id) == [kept_id]
    assert db_session.get(FileCollection, file_collection_id) is None
    context.spatial_manager.delete_layer_for_dataset.assert_any_call(mock.ANY)
    assert f'deleted {orphan_id}  Left behind' in capsys.readouterr().out
    db_session.delete(db_session.get(Dataset, kept_id))
    db_session.commit()


def test_a_dry_run_deletes_nothing(db_session, make_context, capsys):
    orphan = _dataset(db_session, 'Left behind')

    assert migration.run(make_context(dry_run=True)) == ''

    assert _remaining(db_session, orphan.id) == [orphan.id]
    assert f'would delete {orphan.id}  Left behind' in capsys.readouterr().out
    db_session.delete(orphan)
    db_session.commit()


def test_goes_on_after_a_failure_and_names_the_datasets_it_could_not_delete(db_session, make_context, mocker):
    first = _dataset(db_session, 'First')
    second = _dataset(db_session, 'Second')
    first_id, second_id = str(first.id), str(second.id)
    real_delete = migration.delete_dataset

    def delete(session, spatial_manager, dataset, force=False):
        if str(dataset.id) == first_id:
            raise RuntimeError('database went away')
        return real_delete(session, spatial_manager, dataset, force=force)

    mocker.patch.object(migration, 'delete_dataset', side_effect=delete)

    with pytest.raises(MigrationIncomplete) as exc:
        migration.run(make_context())

    assert 'could not be deleted: ' + first_id in str(exc.value)
    assert _remaining(db_session, first_id, second_id) == [first_id]
    db_session.delete(db_session.get(Dataset, first_id))
    db_session.commit()


def test_fails_when_datasets_failed_and_none_was_deleted(db_session, make_context, mocker):
    """Not a problem with single datasets (a bug, a database error): the migration fails, which fails the run."""
    first = _dataset(db_session, 'First')
    second = _dataset(db_session, 'Second')
    first_id, second_id = str(first.id), str(second.id)
    mocker.patch.object(migration, 'delete_dataset', side_effect=RuntimeError('database went away'))

    with pytest.raises(MigrationError) as exc:
        migration.run(make_context())

    assert not isinstance(exc.value, MigrationIncomplete)
    assert str(exc.value).startswith('None of the ')
    assert first_id in str(exc.value) and second_id in str(exc.value)
    assert _remaining(db_session, first_id, second_id) == [first_id, second_id]
    for dataset_id in (first_id, second_id):
        db_session.delete(db_session.get(Dataset, dataset_id))
    db_session.commit()


def test_stops_between_datasets_when_the_time_budget_is_spent(db_session, make_context):
    orphan = _dataset(db_session, 'Left behind')

    with pytest.raises(MigrationIncomplete) as exc:
        migration.run(make_context(deadline=0))  # time.monotonic() is past it

    assert 'stopped when the time budget was spent, with ' in str(exc.value)
    assert _remaining(db_session, orphan.id) == [orphan.id]
    db_session.delete(orphan)
    db_session.commit()


def test_keeps_a_dataset_without_a_project_that_may_still_be_being_created(db_session, make_context, capsys):
    """Dataset.new saves the dataset before it attaches the project; the migration runs while the app is up."""
    new = _dataset(db_session, 'Being created', date_created=LONG_AGO + timedelta(days=30, minutes=-5))

    migration.run(make_context())

    assert _remaining(db_session, new.id) == [new.id]
    assert 'Being created' not in capsys.readouterr().out
    db_session.delete(new)
    db_session.commit()
