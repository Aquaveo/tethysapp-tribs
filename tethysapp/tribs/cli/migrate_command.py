"""``tribs migrate``: run the data migrations this deployment target has not applied yet.

See ``tethysapp/tribs/data_migrations`` for what a data migration is and how runs are recorded. The deployment runs
this command after every upgrade (the Helm chart's migrate Job); it is safe to run by hand at any time.
"""
import logging
import sys
import time

from sqlalchemy import create_engine

from tethysapp.tribs.cli.cli_helpers import (
    add_gs_public_url_argument, make_session, make_spatial_manager, print_error, print_header, print_info,
    print_success, print_warning
)
# The package, not MIGRATIONS: its migrations import the cli package, which imports this module
from tethysapp.tribs import data_migrations
from tethysapp.tribs.data_migrations.runner import (
    APPLIED, MigrationLockedError, acquire_lock, database_exists, ensure_record_table, is_initialized, pending, records,
    release_lock, run_pending
)

log = logging.getLogger(f'tethys.apps.{__name__}')


def add_migrate_parser(subparsers):
    """Register the ``migrate`` sub-command on the ``tribs`` CLI."""
    parser = subparsers.add_parser(
        'migrate',
        help='Run the data migrations this deployment has not applied yet.',
        description='Run the data migrations this deployment has not applied yet, in order, recording each in the '
        'primary database. A migration that fails is recorded with its reason, stops the run (exit status 1) and is '
        'tried again on the next run. One that stops with some datasets failed, or left when the time budget ended, '
        'is recorded as incomplete, saying which; the run goes on and passes with warnings (exit status 0), and the '
        'next run tries those datasets again.',
    )
    parser.add_argument(
        'primary_db',
        help='The url of the primary tRIBS database connection '
        '(e.g.: "postgresql://tethys_super:***@localhost:5435/tribs_primary_db").'
    )
    parser.add_argument(
        'gsurl',
        help='GeoServer url to geoserver rest endpoint '
        '(e.g.: "http://admin:geoserver@localhost:8181/geoserver/rest/").'
    )
    add_gs_public_url_argument(parser)
    parser.add_argument('--list', action='store_true', help='List every migration and its status; run nothing.')
    parser.add_argument(
        '--dry-run', action='store_true', help='Say what the pending migrations would do without changing anything.'
    )
    parser.add_argument(
        '--time-budget',
        type=int,
        metavar='SECONDS',
        help='Stop starting new datasets this long after the command started, and record the migration in progress '
        'as incomplete, for the next run to continue. Give a deployment that ends the run after a fixed time a '
        'budget shorter than that by more than the slowest dataset takes. Default: no budget.',
    )
    parser.set_defaults(func=main)
    return parser


def open_lock_connection(primary_db):
    """A connection of its own for the migration lock, which lasts as long as the connection.

    Returns:
        tuple: (engine, connection); close the connection, then dispose of the engine.
    """
    engine = create_engine(primary_db)
    return engine, engine.connect()


def list_migrations(session, migrations):
    recorded = records(session)
    for migration in migrations:
        status, message = recorded.get(migration.ID, ('pending', ''))
        print(f'  {status:<10} {migration.ID}  {migration.DESCRIPTION}')
        if status != APPLIED and message:
            print(f'             {message}')


def migrate(arguments, migrations=None):
    """Commandline interface for running the pending data migrations.

    Returns:
        int: 0 when nothing failed (including when there was nothing to do, and when migrations are incomplete: the
            last line then starts "Passed with warnings"), 1 otherwise.
    """
    migrations = data_migrations.MIGRATIONS if migrations is None else migrations
    # From here, not from the first migration: whatever ends the run counts from the start of the command
    deadline = None if arguments.time_budget is None else time.monotonic() + arguments.time_budget
    print_header('Running tRIBS data migrations...')
    if not database_exists(arguments.primary_db):
        print_warning(
            'The primary database does not exist yet, so there is no data to migrate. The app creates it '
            'with every migration recorded as applied.'
        )
        return 0

    engine, lock_connection = open_lock_connection(arguments.primary_db)
    try:
        # The lock connection stays in this transaction, which never commits: a database that ends idle sessions
        # (idle_session_timeout) leaves sessions in a transaction alone, lock and all.
        lock_connection.begin()
        if not is_initialized(lock_connection):
            print_warning(
                'The app has not created its tables in the primary database yet, so there is no data to '
                'migrate.'
            )
            return 0
        try:
            acquire_lock(lock_connection)
        except MigrationLockedError as e:
            print_error(str(e))
            return 1
        try:
            return _run(arguments, migrations, deadline)
        finally:
            try:
                release_lock(lock_connection)
            except Exception:  # the lock goes with the connection, closed below; the run's result stands
                log.warning('Could not release the data migration lock; closing its connection.', exc_info=True)
    finally:
        lock_connection.close()
        engine.dispose()


def _run(arguments, migrations, deadline):
    session = make_session(arguments.primary_db)
    try:
        ensure_record_table(session.connection())
        session.commit()

        if arguments.list:
            list_migrations(session, migrations)
            return 0

        todo = pending(session, migrations)
        if not todo:
            print_success('No pending data migrations.')
            return 0
        dry_run_note = ' (dry run: nothing is changed)' if arguments.dry_run else ''
        print_info(f'{len(todo)} pending data migration(s){dry_run_note}:')
        result = run_pending(
            session,
            migrations,
            lambda: make_spatial_manager(arguments.gsurl, public_url=arguments.gs_public_url),
            dry_run=arguments.dry_run,
            deadline=deadline,
        )
        for migration_id, message in result.incomplete:
            print_warning(f'Data migration {migration_id} is incomplete: {message}. The next run continues it.')
        if result.failed:
            print_error(
                f'Data migration {result.failed} failed: {result.reason}. Ran {len(result.ran)} before it; '
                f'{len(todo) - len(result.ran) - 1} after it did not run.'
            )
            return 1
    finally:
        session.close()

    if arguments.dry_run:
        print_info('Dry run: nothing changed.')
    elif result.incomplete:
        # Deploy pipelines look for "Passed with warnings" in the migrate Job's log (helm/tribs-common/README.md)
        print_warning(
            f'Passed with warnings: {len(result.incomplete)} of the {len(result.ran)} data migration(s) that ran '
            'are incomplete (see above). Run again to continue them; `tribs migrate --list` shows what is left.'
        )
    else:
        print_success(f'Applied {len(result.ran)} data migration(s).')
    return 0


def main(arguments):
    """Entry point used by the ``tribs`` CLI: exit with the command's status code."""
    sys.exit(migrate(arguments))
