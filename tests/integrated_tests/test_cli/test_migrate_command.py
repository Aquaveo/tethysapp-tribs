"""Tests for ``tribs migrate`` (tethysapp/tribs/cli/migrate_command.py) and the data migration runner."""
import argparse
import uuid
from argparse import Namespace
from types import SimpleNamespace
from unittest import mock

import pytest
from sqlalchemy import create_engine, text
from sqlalchemy.engine import make_url
from sqlalchemy.exc import OperationalError

from tethysapp.tribs.cli import migrate_command as cmd
from tethysapp.tribs.data_migrations import MIGRATIONS
from tethysapp.tribs.data_migrations import runner
from tethysapp.tribs.data_migrations.runner import (
    DataMigrationItem, DataMigrationRecord, MigrationError, MigrationIncomplete
)

from tests.integrated_tests.test_cli.command_session import CommandSession


def fake_migration(calls, name, effect=None):
    """A migration module stand-in that records its runs in ``calls`` and returns a summary or raises ``effect``."""
    migration_id = f'test_{name}_{uuid.uuid4().hex[:8]}'

    def run(context):
        calls.append((migration_id, context.dry_run))
        if effect is not None:
            raise effect
        return f'{name} done'

    return SimpleNamespace(ID=migration_id, DESCRIPTION=f'Fake migration {name}.', run=run)


@pytest.fixture
def command(db_connection, mocker):
    """Point the command at the test database; the lock is taken on the shared test connection."""
    mocker.patch.object(cmd, 'database_exists', return_value=True)
    mocker.patch.object(cmd, 'make_session', side_effect=lambda primary_db: CommandSession(db_connection))
    mocker.patch.object(cmd, 'open_lock_connection', return_value=(mock.MagicMock(), db_connection))
    mocker.patch.object(db_connection, 'close')  # the module's shared connection stays open
    mocker.patch.object(db_connection, 'begin')  # and in the transaction it is already in
    make_spatial_manager = mocker.patch.object(cmd, 'make_spatial_manager')
    return SimpleNamespace(make_spatial_manager=make_spatial_manager)


def migrate(migrations, **options):
    defaults = dict(
        primary_db='postgresql://test',
        gsurl='http://admin:geoserver@geoserver:8080/geoserver/rest/',
        gs_public_url='https://tribs.example.com',
        list=False,
        dry_run=False,
        time_budget=None,
    )
    return cmd.migrate(Namespace(**{**defaults, **options}), migrations=migrations)


def record(db_session, migration):
    db_session.expire_all()
    return db_session.get(DataMigrationRecord, migration.ID)


def test_runs_pending_migrations_in_order_and_records_them(command, db_session, capsys):
    calls = []
    first, second = fake_migration(calls, 'first'), fake_migration(calls, 'second')

    assert migrate([first, second]) == 0

    assert calls == [(first.ID, False), (second.ID, False)]
    assert (record(db_session, first).status, record(db_session, first).message) == ('applied', 'first done')
    assert record(db_session, second).status == 'applied'
    assert 'Applied 2 data migration(s).' in capsys.readouterr().out


def test_an_applied_migration_does_not_run_again(command, capsys):
    calls = []
    migration = fake_migration(calls, 'once')
    assert migrate([migration]) == 0

    assert migrate([migration]) == 0

    assert calls == [(migration.ID, False)]
    assert 'No pending data migrations.' in capsys.readouterr().out


def test_a_failure_is_recorded_stops_the_run_and_is_retried_next_time(command, db_session, capsys):
    calls = []
    first = fake_migration(calls, 'first')
    failing = fake_migration(calls, 'failing', effect=MigrationError('3 of 4 datasets regenerated; d4 failed'))
    last = fake_migration(calls, 'last')

    assert migrate([first, failing, last]) == 1

    assert [migration_id for migration_id, _ in calls] == [first.ID, failing.ID]
    assert (record(db_session,
                   failing).status, record(db_session,
                                           failing).message) == ('failed', '3 of 4 datasets regenerated; d4 failed')
    assert record(db_session, last) is None
    out = capsys.readouterr().out
    assert f'Data migration {failing.ID} failed: 3 of 4 datasets regenerated; d4 failed.' in out
    assert '1 after it did not run' in out

    calls.clear()
    fixed = SimpleNamespace(ID=failing.ID, DESCRIPTION=failing.DESCRIPTION, run=lambda context: 'fixed')
    assert migrate([first, fixed, last]) == 0

    assert calls == [(last.ID, False)]
    assert (record(db_session, failing).status, record(db_session, failing).message) == ('applied', 'fixed')
    assert record(db_session, last).status == 'applied'


def test_an_unexpected_error_is_recorded_with_its_type(command, db_session):
    failing = fake_migration([], 'broken', effect=KeyError('viz'))

    assert migrate([failing]) == 1

    assert record(db_session, failing).message == "KeyError: 'viz'"


def test_a_dry_run_records_nothing(command, db_session, capsys):
    calls = []
    migration = fake_migration(calls, 'dry')

    assert migrate([migration], dry_run=True) == 0

    assert calls == [(migration.ID, True)]
    assert record(db_session, migration) is None
    assert 'Dry run: nothing changed.' in capsys.readouterr().out


def test_list_shows_each_migration_and_runs_nothing(command, capsys):
    calls = []
    applied, waiting = fake_migration(calls, 'applied'), fake_migration(calls, 'waiting')
    assert migrate([applied]) == 0
    calls.clear()
    capsys.readouterr()

    assert migrate([applied, waiting], list=True) == 0

    assert calls == []
    out = capsys.readouterr().out
    assert f'applied    {applied.ID}' in out
    assert f'pending    {waiting.ID}' in out


def test_the_spatial_manager_gets_the_public_geoserver_url(command):
    def run(context):
        context.spatial_manager
        return 'used GeoServer'

    migration = SimpleNamespace(ID=f'test_gs_{uuid.uuid4().hex[:8]}', DESCRIPTION='Uses GeoServer.', run=run)

    assert migrate([migration]) == 0

    command.make_spatial_manager.assert_called_once_with(
        'http://admin:geoserver@geoserver:8080/geoserver/rest/', public_url='https://tribs.example.com'
    )


def test_a_run_stops_when_another_run_holds_the_lock(command, db_url, capsys):
    calls = []
    engine = create_engine(db_url)
    try:
        with engine.connect() as other:
            runner.acquire_lock(other)
            try:
                assert migrate([fake_migration(calls, 'blocked')]) == 1
            finally:
                runner.release_lock(other)
    finally:
        engine.dispose()

    assert calls == []
    assert 'Another data migration run is in progress' in capsys.readouterr().out


def test_nothing_runs_when_the_primary_database_does_not_exist(command, mocker, capsys):
    mocker.patch.object(cmd, 'database_exists', return_value=False)
    calls = []

    assert migrate([fake_migration(calls, 'early')]) == 0

    assert calls == []
    assert 'The primary database does not exist yet' in capsys.readouterr().out


def test_nothing_runs_before_the_app_creates_its_tables(command, mocker, capsys):
    mocker.patch.object(cmd, 'is_initialized', return_value=False)
    calls = []

    assert migrate([fake_migration(calls, 'early')]) == 0

    assert calls == []
    assert 'has not created its tables' in capsys.readouterr().out


def test_database_exists(db_url):
    assert runner.database_exists(db_url)
    assert not runner.database_exists(str(make_url(db_url).set(database=f'missing_{uuid.uuid4().hex}')))


def test_a_new_primary_database_starts_with_every_migration_applied(db_session):
    """The db_connection fixture runs the app's initializer with first_time=True, as syncstores does."""
    assert runner.pending(db_session, MIGRATIONS) == []
    assert {runner.statuses(db_session)[migration.ID] for migration in MIGRATIONS} == {'applied'}


def test_a_failure_after_a_database_error_is_still_recorded(command, db_session):
    """A failed statement leaves the transaction unusable until rolled back; the failure must still be recorded."""
    migration_id = f'test_bad_sql_{uuid.uuid4().hex[:8]}'

    def run(context):
        context.session.execute(text('SELECT * FROM no_such_table'))

    migration = SimpleNamespace(ID=migration_id, DESCRIPTION='Runs bad SQL.', run=run)

    assert migrate([migration]) == 1

    assert record(db_session, migration).status == 'failed'
    assert 'no_such_table' in record(db_session, migration).message


def test_the_lock_is_released_after_a_run(command, db_url):
    assert migrate([fake_migration([], 'any')]) == 0

    engine = create_engine(db_url)
    try:
        with engine.connect() as other:
            assert other.execute(text('SELECT pg_try_advisory_lock(:key)'), {'key': runner.LOCK_KEY}).scalar()
            runner.release_lock(other)
    finally:
        engine.dispose()


def test_a_failure_to_release_the_lock_does_not_change_the_result(command, mocker, caplog):
    release = mocker.patch.object(cmd, 'release_lock', side_effect=OperationalError('unlock', {}, Exception('gone')))

    assert migrate([fake_migration([], 'any')]) == 0

    release.assert_called_once()
    assert 'Could not release the data migration lock' in caplog.text


def test_a_retry_skips_the_items_an_earlier_run_finished(command, db_session):
    """mark_done survives the failure; once the migration is applied its item rows are deleted."""
    attempts = []
    migration_id = f'test_items_{uuid.uuid4().hex[:8]}'

    def run(context):
        todo = [item for item in ('a', 'b') if not context.is_done(item)]
        attempts.append(todo)
        for item in todo:
            if item == 'b' and len(attempts) == 1:
                raise MigrationError('b failed')
            context.mark_done(item)
        return 'done'

    migration = SimpleNamespace(ID=migration_id, DESCRIPTION='Works through items.', run=run)

    assert migrate([migration]) == 1
    assert migrate([migration]) == 0

    assert attempts == [['a', 'b'], ['b']]
    assert record(db_session, migration).status == 'applied'
    assert db_session.query(DataMigrationItem).filter_by(migration_id=migration_id).count() == 0


def test_a_dry_run_shows_why_a_migration_failed(command, capsys):
    failing = fake_migration([], 'failing', effect=MigrationError('three datasets failed'))

    assert migrate([failing], dry_run=True) == 1

    assert f'Data migration {failing.ID} failed: three datasets failed.' in capsys.readouterr().out


def test_database_exists_waits_for_the_server(mocker):
    sleep = mocker.patch.object(runner.time, 'sleep')

    with pytest.raises(OperationalError):
        runner.database_exists('postgresql://nobody:x@127.0.0.1:1/missing', attempts=3, wait_seconds=0.5)

    assert [call.args for call in sleep.call_args_list] == [(0.5, ), (0.5, )]


def test_stamping_keeps_what_a_migrate_run_recorded(command, db_connection, db_session):
    """syncstores and a deployment's migrate run can meet on a new database: stamping keeps a recorded failure."""
    failing = fake_migration([], 'failing', effect=MigrationError('broken'))
    assert migrate([failing]) == 1
    new = fake_migration([], 'new')

    runner.stamp_all(db_connection, [failing, new])

    assert record(db_session, failing).status == 'failed'
    assert record(db_session, new).status == 'applied'


def test_an_incomplete_migration_does_not_fail_the_run_and_is_retried_for_what_is_left(command, db_session, capsys):
    """Some datasets failing makes the migration incomplete: recorded with its message, a warning, exit status 0, the
    migrations after it still run, and the next run tries it again, skipping the items it finished."""
    attempts = []
    migration_id = f'test_partial_{uuid.uuid4().hex[:8]}'

    def run(context):
        todo = [item for item in ('a', 'b', 'c') if not context.is_done(item)]
        attempts.append(todo)
        failed = [item for item in todo if item == 'b' and len(attempts) == 1]
        for item in todo:
            if item not in failed:
                context.mark_done(item)
        if failed:
            raise MigrationIncomplete('Regenerated 2 of 3 dataset(s); these failed: b')
        return 'all done'

    partial = SimpleNamespace(ID=migration_id, DESCRIPTION='Some items fail.', run=run)
    calls = []
    last = fake_migration(calls, 'last')

    assert migrate([partial, last]) == 0

    assert (record(db_session, partial).status, record(db_session, partial).message) == (
        'incomplete', 'Regenerated 2 of 3 dataset(s); these failed: b'
    )
    assert record(db_session, last).status == 'applied'
    out = capsys.readouterr().out
    assert f'Data migration {migration_id} is incomplete: Regenerated 2 of 3 dataset(s); these failed: b.' in out
    # The last line, which deploy pipelines look for in the migrate Job's log
    assert 'Passed with warnings: 1 of the 2 data migration(s) that ran are incomplete' in out.splitlines()[-1]

    assert migrate([partial, last], list=True) == 0
    out = capsys.readouterr().out
    assert f'incomplete {migration_id}' in out
    assert 'these failed: b' in out

    assert migrate([partial, last]) == 0

    assert attempts == [['a', 'b', 'c'], ['b']]
    assert calls == [(last.ID, False)]
    assert record(db_session, partial).status == 'applied'
    assert db_session.query(DataMigrationItem).filter_by(migration_id=migration_id).count() == 0


@pytest.mark.parametrize('time_budget, has_deadline', [(None, False), (600, True)])
def test_the_time_budget_gives_the_migrations_a_deadline(command, time_budget, has_deadline):
    contexts = []
    migration = SimpleNamespace(
        ID=f'test_budget_{uuid.uuid4().hex[:8]}', DESCRIPTION='Looks at its context.', run=contexts.append
    )

    assert migrate([migration], time_budget=time_budget) == 0

    assert (contexts[0].deadline is not None) == has_deadline
    assert not contexts[0].out_of_time()


def test_the_command_takes_a_time_budget():
    subparsers = argparse.ArgumentParser().add_subparsers()
    parser = cmd.add_migrate_parser(subparsers)

    assert parser.parse_args(['db', 'gs']).time_budget is None
    assert parser.parse_args(['db', 'gs', '--time-budget', '2700']).time_budget == 2700


def test_a_failure_after_an_incomplete_migration_fails_the_run_without_passing_with_warnings(command, capsys):
    calls = []
    partial = fake_migration(calls, 'partial', effect=MigrationIncomplete('Regenerated 1 of 2 dataset(s)'))
    broken = fake_migration(calls, 'broken', effect=MigrationError('GeoServer cannot be used'))

    assert migrate([partial, broken]) == 1

    out = capsys.readouterr().out
    assert f'Data migration {broken.ID} failed: GeoServer cannot be used' in out
    assert 'Passed with warnings' not in out
