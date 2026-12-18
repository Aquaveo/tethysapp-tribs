from tethysext.atcore.models.app_users import initialize_app_users_db


def init_primary_db(engine, first_time):
    """
    Initializer for the primary database.
    """
    from tribs_adapter.resources import Project, Scenario, Dataset, Realization  # noqa: F401, F403
    from tribs_adapter.app_users import TribsOrganization  # noqa: F401, F403
    from tethysapp.tribs.data_migrations import MIGRATIONS
    from tethysapp.tribs.data_migrations.runner import stamp_all

    # Initialize app users tables
    initialize_app_users_db(engine, first_time)

    if first_time:
        # A new database has no old data to bring up to date: start it with every data migration applied
        stamp_all(engine, MIGRATIONS)
