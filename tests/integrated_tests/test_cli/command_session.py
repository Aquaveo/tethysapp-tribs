"""A session for CLI commands under test, on the shared test connection."""
from sqlalchemy import event
from sqlalchemy.orm import Session


class CommandSession(Session):
    """A session for the command whose commits and rollbacks end at a savepoint.

    The test sessions share one connection inside an outer transaction, and a session on such a connection commits
    or rolls back whatever transaction is innermost. Without a savepoint of its own for every transaction, a
    rollback in the command after one of its commits would undo the rows the fixtures created, which a rollback
    never does in production. See "Joining a Session into an External Transaction" in the SQLAlchemy docs.
    """
    def __init__(self, connection):
        super().__init__(connection)
        self._connection = connection
        self._closing = False
        self._savepoint = connection.begin_nested()
        event.listen(self, 'after_transaction_end', self._restart_savepoint)

    def _restart_savepoint(self, _session, _transaction):
        if not self._closing and not self._savepoint.is_active:
            self._savepoint = self._connection.begin_nested()

    def close(self):
        self._closing = True
        super().close()
        if self._savepoint.is_active:
            self._savepoint.commit()
