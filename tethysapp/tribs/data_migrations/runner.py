"""Run the data migrations that a deployment target has not applied yet, and record what each did.

A data migration brings existing data up to date with a release: it regenerates visualizations, rewrites dataset
attributes and the like. Each one runs once per deployment target. Whether it has is recorded in the
``tribs_data_migrations`` table of the primary database, one row per migration:

- ``applied``: it ran to the end. It is never run again.
- ``incomplete``: it stopped in order, but some of its items (datasets) failed or were left when the time budget
  ended; it raised ``MigrationIncomplete``. The row says which. The run goes on to the next migration and does not
  fail (it passes with warnings), and the next run tries this one again.
- ``failed``: it raised anything else. The row holds the reason, the run stops and fails, and the next run tries it
  again.

A migration must therefore be safe to run more than once, and to run again after it stopped half way. One that works
through many items can record each one it finishes (``MigrationContext.mark_done``, in
``tribs_data_migration_items``) and skip those on the next run (``is_done``), so a retry only does what is left. Those
rows are deleted once the migration is applied.

A run can have a time budget (``tribs migrate --time-budget``), for a deployment that ends the run after a fixed time.
A migration that works through many items asks ``MigrationContext.out_of_time`` before each one and, when the budget
is spent, stops and raises ``MigrationIncomplete``, so the run ends recorded instead of being killed part way through
an item, and the next run continues.

Items that fail make a migration ``incomplete`` only when that is a problem with those items. A migration raises
``MigrationError`` instead, which fails the run, when none of its items has ever succeeded or what it needs (GeoServer,
see ``MigrationContext.check_geoserver``) cannot be used: such a failure is not about the items.

A new primary database starts with every known migration recorded as applied (see ``stamp_all``), because there is
no old data to bring up to date.
"""
import importlib.metadata
import logging
import time
from datetime import datetime, timezone
from typing import NamedTuple

import requests
from sqlalchemy import Column, DateTime, String, Text, create_engine, delete, inspect, text
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.engine import Engine, make_url
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session, declarative_base

log = logging.getLogger(f'tethys.apps.{__name__}')

APPLIED = 'applied'
INCOMPLETE = 'incomplete'
FAILED = 'failed'

# Any fixed number: it only has to differ from the other advisory locks taken on the same database
LOCK_KEY = 2502044

# The table every initialized primary database has (atcore's resources, which datasets are)
INITIALIZED_MARKER_TABLE = 'app_users_resources'

Base = declarative_base()


class DataMigrationRecord(Base):
    """What became of one data migration on this deployment target."""
    __tablename__ = 'tribs_data_migrations'

    id = Column(String(128), primary_key=True)
    status = Column(String(16), nullable=False)
    ran_at = Column(DateTime(timezone=True), nullable=False)
    app_version = Column(String(64), nullable=False)
    message = Column(Text, nullable=False, default='')


class DataMigrationItem(Base):
    """One item (a dataset) a migration that has not been applied yet has finished."""
    __tablename__ = 'tribs_data_migration_items'

    migration_id = Column(String(128), primary_key=True)
    item_id = Column(String(128), primary_key=True)


class MigrationContext:
    """What a migration's ``run(context)`` works with.

    Attributes:
        session (Session): Session on the primary database. The migration commits its own work.
        spatial_manager (TribsSpatialManager): GeoServer access, made the first time it is used.
        dry_run (bool): Report what would be done without changing anything.
        deadline (float): When the run's time budget ends, as ``time.monotonic()`` gives it. None: no budget.
    """
    def __init__(self, session, make_spatial_manager, dry_run=False, migration_id=None, deadline=None):
        self.session = session
        self.dry_run = dry_run
        self.migration_id = migration_id
        self.deadline = deadline
        self._make_spatial_manager = make_spatial_manager
        self._spatial_manager = None

    def is_done(self, item_id):
        """Whether an earlier run of this migration finished ``item_id`` (see ``mark_done``)."""
        return self.session.get(DataMigrationItem, (self.migration_id, str(item_id))) is not None

    def mark_done(self, item_id):
        """Record that this migration finished ``item_id``, and commit, so a retry after a failure skips it."""
        if self.dry_run:
            return
        self.session.merge(DataMigrationItem(migration_id=self.migration_id, item_id=str(item_id)))
        self.session.commit()

    def out_of_time(self):
        """Whether the run's time budget is spent: ask before each item, and stop with ``MigrationIncomplete``."""
        return self.deadline is not None and time.monotonic() >= self.deadline

    @property
    def spatial_manager(self):
        if self._spatial_manager is None:
            self._spatial_manager = self._make_spatial_manager()
        return self._spatial_manager

    def check_geoserver(self, attempts=6, wait_seconds=10, timeout=30):
        """Raise MigrationError unless GeoServer's REST API answers with the credentials given.

        For a migration whose items need GeoServer: checked before the items, an outage fails the migration instead
        of failing (or, for a delete, half doing) each item in turn. GeoServer may be restarting with the release:
        a request that gets no answer, or a server error, is tried ``attempts`` times, ``wait_seconds`` apart.
        """
        engine = self.spatial_manager.gs_engine
        url = engine.endpoint.rstrip('/') + '/workspaces.json'
        for attempt in range(1, attempts + 1):
            try:
                status = requests.get(url, auth=(engine.username, engine.password), timeout=timeout).status_code
                problem = None if status == 200 else f'answered {status}'
            except requests.RequestException as e:
                status, problem = None, f'{type(e).__name__}: {e}'
            if problem is None:
                return
            if status is not None and status < 500:  # wrong credentials or url: waiting does not help
                break
            if attempt < attempts:
                log.warning(f'GeoServer is not answering yet (attempt {attempt} of {attempts}): {problem}')
                time.sleep(wait_seconds)
        if status == 401:
            problem = 'the username and password were refused'
        raise MigrationError(f'GeoServer cannot be used ({problem})')

    @staticmethod
    def report(message):
        # Flushed: the migrate Job's output is not a terminal, and a killed run would lose what was buffered
        print(f'  {message}', flush=True)


class MigrationError(Exception):
    """A migration did not finish. Its message is recorded and shown, and the run stops."""


class MigrationIncomplete(MigrationError):
    """A migration stopped in order, but some of its items failed or are left for the next run. Its message, which
    says which, is recorded and shown; the run goes on, and the next run tries the migration again."""


class RunResult(NamedTuple):
    """What ``run_pending`` did."""
    ran: list  # ids of the migrations that ran to the end, incomplete ones included
    incomplete: list  # (id, message) of the migrations that finished with items that failed
    failed: str | None = None  # id of the migration that failed and stopped the run
    reason: str | None = None  # why it failed


class MigrationLockedError(Exception):
    """Another run holds the migration lock."""


def app_version():
    try:
        return importlib.metadata.version('tethysapp-tribs')
    except importlib.metadata.PackageNotFoundError:
        return 'unknown'


def database_exists(primary_db, attempts=24, wait_seconds=5):
    """Whether the database named in the ``primary_db`` url exists on its server.

    The server may still be starting (a new deployment starts it alongside the app): the connection is tried
    ``attempts`` times, ``wait_seconds`` apart, before its error is raised.
    """
    url = make_url(primary_db)
    engine = create_engine(url.set(database='postgres'))
    try:
        for attempt in range(1, attempts + 1):
            try:
                with engine.connect() as connection:
                    found = connection.execute(
                        text('SELECT 1 FROM pg_database WHERE datname = :name'), {
                            'name': url.database
                        }
                    ).scalar()
                return found is not None
            except OperationalError:
                if attempt == attempts:
                    raise
                log.warning(f'The database server is not accepting connections yet (attempt {attempt} of {attempts}).')
                time.sleep(wait_seconds)
    finally:
        engine.dispose()


def is_initialized(connection):
    """Whether the app has created its tables in this database yet."""
    return inspect(connection).has_table(INITIALIZED_MARKER_TABLE)


def ensure_record_table(connection):
    """Create the record tables if they do not exist. Hold the migration lock: two creators at once collide."""
    Base.metadata.create_all(
        bind=connection, tables=[DataMigrationRecord.__table__, DataMigrationItem.__table__], checkfirst=True
    )


def stamp_all(bind, migrations):
    """Record every migration as applied: for a new database, which has no old data to migrate.

    Waits for a ``tribs migrate`` run that started first (it holds the migration lock) and keeps what it recorded.

    Args:
        bind (Engine or Connection): The primary database. Given an Engine, a connection of its own is opened and
            closed here.
    """
    own_connection = isinstance(bind, Engine)
    # One connection for the lock, the work and the unlock: a session-level lock is held by its connection
    connection = bind.connect() if own_connection else bind
    try:
        connection.execute(text('SELECT pg_advisory_lock(:key)'), {'key': LOCK_KEY})
        try:
            session = Session(bind=connection)
            try:
                ensure_record_table(session.connection())
                now, version = datetime.now(timezone.utc), app_version()
                for migration in migrations:
                    session.execute(
                        insert(DataMigrationRecord).values(
                            id=migration.ID,
                            status=APPLIED,
                            ran_at=now,
                            app_version=version,
                            message='new database: nothing to migrate'
                        ).on_conflict_do_nothing(index_elements=['id'])
                    )
                session.commit()
            finally:
                session.close()
        finally:
            try:
                connection.execute(text('SELECT pg_advisory_unlock(:key)'), {'key': LOCK_KEY})
            except Exception:  # after a failure above; closing the connection releases the lock
                log.warning('Could not release the data migration lock.', exc_info=True)
    finally:
        if own_connection:
            connection.close()


def statuses(session):
    """``{migration id: status}`` of every recorded migration."""
    return dict(session.query(DataMigrationRecord.id, DataMigrationRecord.status))


def records(session):
    """``{migration id: (status, message)}`` of every recorded migration."""
    query = session.query(DataMigrationRecord.id, DataMigrationRecord.status, DataMigrationRecord.message)
    return {migration_id: (status, message) for migration_id, status, message in query}


def pending(session, migrations):
    """The migrations not recorded as applied, in the order they run."""
    done = {migration_id for migration_id, status in statuses(session).items() if status == APPLIED}
    return [migration for migration in migrations if migration.ID not in done]


def _record(session, migration_id, status, message):
    record = session.get(DataMigrationRecord, migration_id) or DataMigrationRecord(id=migration_id)
    record.status = status
    record.ran_at = datetime.now(timezone.utc)
    record.app_version = app_version()
    record.message = message or ''
    session.add(record)


def run_pending(session, migrations, make_spatial_manager, dry_run=False, deadline=None):
    """Run the pending migrations in order, recording each, and stop at the first that fails (an incomplete one does
    not stop the run).

    Args:
        session (Session): Session on an initialized primary database whose record table exists.
        migrations (list): Migration modules (``ID``, ``DESCRIPTION``, ``run(context)``), in the order they run.
        make_spatial_manager (callable): Makes the spatial manager, if a migration needs one.
        dry_run (bool): Have each migration report what it would do; record nothing.
        deadline (float): When the run's time budget ends (see ``MigrationContext``). None: no budget.

    Returns:
        RunResult: What ran, what was incomplete, and what failed.
    """
    ran, incomplete = [], []
    for migration in pending(session, migrations):
        print(f'{migration.ID}: {migration.DESCRIPTION}')
        context = MigrationContext(
            session, make_spatial_manager, dry_run=dry_run, migration_id=migration.ID, deadline=deadline
        )
        try:
            summary = migration.run(context)
        except MigrationIncomplete as e:
            session.rollback()  # whatever the last item left; the items done are committed
            log.warning(f'Data migration {migration.ID} is incomplete: {e}')
            if not dry_run:
                _record(session, migration.ID, INCOMPLETE, str(e))  # its finished items are kept for the retry
                session.commit()
            ran.append(migration.ID)
            incomplete.append((migration.ID, str(e)))
            continue
        except Exception as e:
            session.rollback()  # the failure may have left the transaction unusable
            log.exception(f'Data migration {migration.ID} failed')
            reason = str(e) if isinstance(e, MigrationError) else f'{type(e).__name__}: {e}'
            if not dry_run:
                _record(session, migration.ID, FAILED, reason)
                session.commit()
            return RunResult(ran, incomplete, migration.ID, reason)
        if not dry_run:
            _record(session, migration.ID, APPLIED, summary)
            session.execute(delete(DataMigrationItem).where(DataMigrationItem.migration_id == migration.ID))
            session.commit()
        ran.append(migration.ID)
    return RunResult(ran, incomplete)


def acquire_lock(connection):
    """Take the migration lock on ``connection`` for as long as it stays open, or raise MigrationLockedError."""
    if not connection.execute(text('SELECT pg_try_advisory_lock(:key)'), {'key': LOCK_KEY}).scalar():
        raise MigrationLockedError('Another data migration run is in progress on this database.')


def release_lock(connection):
    connection.execute(text('SELECT pg_advisory_unlock(:key)'), {'key': LOCK_KEY})
