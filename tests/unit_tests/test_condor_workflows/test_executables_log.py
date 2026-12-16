import pytest

from tribs_adapter.common import job_args

from tethysapp.tribs.condor_workflows.executables import (
    update_status_exe, upload_realization_exe, upload_scenario_exe
)

# How loggable_args masks a url's password is tested in tribs-adapter (tribs_adapter/common/job_args.py)
DB_URL = 'postgresql://tethys_super:db-secret@db:5432/tribs_primary_db'


@pytest.mark.parametrize('module', [upload_scenario_exe, upload_realization_exe, update_status_exe])
def test_every_executable_logs_its_args_with_the_adapter_helper(module):
    assert module.loggable_args is job_args.loggable_args


def test_loggable_args_of_the_scenario_upload_hide_the_geoserver_password():
    args = [
        DB_URL,
        'project-id',
        'scenario-id',
        'SALAS.zip',
        '26913',
        'http://geoserver:8080/geoserver/rest/',
        'http://localhost:8080/geoserver/rest/',
        'admin',
        'gs-secret',
        'upload',
    ]

    position = upload_scenario_exe.PASSWORD_POSITION
    logged = ', '.join(upload_scenario_exe.loggable_args(args, password_position=position))

    assert 'gs-secret' not in logged and 'db-secret' not in logged
    assert 'admin, ***, upload' in logged and 'SALAS.zip, 26913' in logged


def test_loggable_args_of_the_realization_upload_hide_the_geoserver_password():
    args = [
        DB_URL,
        'project-id',
        'scenario-id',
        'realization-id',
        'run.zip',
        '26913',
        'http://geoserver:8080/geoserver/rest/',
        'http://localhost:8080/geoserver/rest/',
        'admin',
        'gs-secret',
        'upload',
    ]

    position = upload_realization_exe.PASSWORD_POSITION
    logged = ', '.join(upload_realization_exe.loggable_args(args, password_position=position))

    assert 'gs-secret' not in logged and 'db-secret' not in logged
    assert 'admin, ***, upload' in logged


@pytest.mark.parametrize('module, position', [(upload_scenario_exe, 8), (upload_realization_exe, 9)])
def test_the_password_position_is_where_the_upload_workflow_puts_the_geoserver_password(module, position):
    # scenario_upload.py and realization_upload.py pass gs_engine.password at these positions
    assert module.PASSWORD_POSITION == position
