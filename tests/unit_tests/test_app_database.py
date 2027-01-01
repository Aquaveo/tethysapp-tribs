import os

import pytest
from sqlalchemy import create_engine, text
from sqlalchemy.engine import make_url
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import NullPool
from tethys_sdk.base import TethysAppBase

from tethysapp.tribs.app import Tribs

URL = make_url('postgresql://someone:secret@nowhere:5432/tribs_primary_db')
OTHER_URL = make_url('postgresql://someone:secret@nowhere:5432/another_db')


@pytest.fixture
def tethys_url(mocker):
    """Tethys' own method, answering with URL; and no engines kept from other tests."""
    mocker.patch.object(Tribs, '_engines', {})
    return mocker.patch.object(TethysAppBase, 'get_persistent_store_database', return_value=URL)


def test_get_persistent_store_database_shares_one_engine(tethys_url):
    first = Tribs.get_persistent_store_database('primary_db')
    second = Tribs.get_persistent_store_database('primary_db')

    assert first is second
    assert first.url == URL


def test_get_persistent_store_database_engine_has_no_pool(tethys_url):
    engine = Tribs.get_persistent_store_database('primary_db')

    assert isinstance(engine.pool, NullPool)


def test_get_persistent_store_database_sessionmaker_uses_the_shared_engine(tethys_url):
    make_session = Tribs.get_persistent_store_database('primary_db', as_sessionmaker=True)

    assert isinstance(make_session, sessionmaker)
    assert make_session.kw['bind'] is Tribs.get_persistent_store_database('primary_db')


def test_get_persistent_store_database_as_url_is_tethys_answer(tethys_url):
    assert Tribs.get_persistent_store_database('primary_db', as_url=True) is URL
    tethys_url.assert_called_once_with('primary_db', as_url=True)


def test_get_persistent_store_database_sessionmaker_wins_over_url(tethys_url):
    make_session = Tribs.get_persistent_store_database('primary_db', as_url=True, as_sessionmaker=True)

    assert isinstance(make_session, sessionmaker)


def test_get_persistent_store_database_another_database_has_its_own_engine(tethys_url):
    engine = Tribs.get_persistent_store_database('primary_db')
    tethys_url.return_value = OTHER_URL

    other = Tribs.get_persistent_store_database('other_db')

    assert other is not engine
    assert other.url == OTHER_URL


@pytest.mark.parametrize('kwargs', [{}, {'as_sessionmaker': True}, {'as_url': True}])
def test_get_persistent_store_database_setting_not_assigned(tethys_url, kwargs):
    tethys_url.return_value = None  # Tethys logs the unassigned setting and returns nothing

    assert Tribs.get_persistent_store_database('primary_db', **kwargs) is None


def test_get_persistent_store_database_closed_sessions_leave_no_connection(tethys_url):
    database = os.environ.get('TRIBSAPP_TEST_DATABASE')
    if not database:
        pytest.skip('TRIBSAPP_TEST_DATABASE is not set')
    # The connections of this test are told apart by their application name
    tethys_url.return_value = make_url(database).update_query_dict({'application_name': 'tribs_engine_test'})
    watcher = create_engine(database, poolclass=NullPool)

    def idle_connections():
        with watcher.connect() as connection:
            return connection.execute(
                text("SELECT count(*) FROM pg_stat_activity WHERE application_name = 'tribs_engine_test'")
            ).scalar()

    for _ in range(5):  # five requests, each as a view does it
        session = Tribs.get_persistent_store_database('primary_db', as_sessionmaker=True)()
        try:
            session.execute(text('SELECT 1'))
        finally:
            session.close()

    assert idle_connections() == 0
