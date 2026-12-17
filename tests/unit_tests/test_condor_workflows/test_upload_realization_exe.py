import zipfile
from types import SimpleNamespace
from unittest import mock

import pytest

from tethysapp.tribs.condor_workflows.executables import upload_realization_exe
from tethysapp.tribs.condor_workflows.executables.upload_realization_exe import check_collected_output, \
    record_failure
from tribs_adapter.resources import Realization


def test_check_collected_output_accepts_output_collected_without_a_problem():
    realization = SimpleNamespace(linked_datasets=['Time-Integrated Output', 'Output Mesh'], output_problems=[])

    assert check_collected_output(realization, '/upload/salas/salas.in', '/upload/salas') is None


def test_check_collected_output_refuses_an_upload_without_output():
    realization = SimpleNamespace(linked_datasets=[], output_problems=[])

    with pytest.raises(RuntimeError, match=r'No output files were found .* of "salas.in" \(relative to /upload/salas'):
        check_collected_output(realization, '/upload/salas/salas.in', '/upload/salas')


def test_check_collected_output_refuses_output_whose_mesh_was_not_kept():
    """The output would be drawn on the scenario mesh: on the wrong cells when tRIBS renumbered the nodes."""
    problem = 'The run wrote no mesh with salas: there are no salas.nodes, .edges, .tri and .z files.'
    realization = SimpleNamespace(linked_datasets=['Time-Integrated Output'], output_problems=[problem])

    with pytest.raises(RuntimeError) as error:
        check_collected_output(realization, '/upload/salas/salas.in', '/upload/salas')

    assert str(error.value) == f'The output of the run in "salas.in" could not all be collected: {problem}'


def test_check_collected_output_accepts_a_realization_of_an_adapter_without_output_problems():
    realization = SimpleNamespace(linked_datasets=['Time-Integrated Output'])

    assert check_collected_output(realization, '/upload/salas/salas.in', '/upload/salas') is None


def test_run_ends_the_upload_in_error_when_the_output_was_not_all_collected(tmp_path):
    problem = 'The run wrote no mesh with salas: there are no salas.nodes, .edges, .tri and .z files.'
    realization = mock.MagicMock(linked_datasets=['Time-Integrated Output'], output_problems=[problem])
    session = mock.MagicMock()
    session.query.return_value.get.return_value = realization
    archive = tmp_path / 'salas.zip'
    with zipfile.ZipFile(archive, 'w') as z:
        z.writestr('salas/salas.in', 'STARTDATE:\n')

    with mock.patch.object(upload_realization_exe, 'sessionmaker', return_value=mock.Mock(return_value=session)), \
         mock.patch.object(upload_realization_exe, 'create_engine'), \
         mock.patch.object(upload_realization_exe, 'GeoServerSpatialDatasetEngine'), \
         mock.patch.object(upload_realization_exe, 'TribsSpatialManager'), \
         pytest.raises(RuntimeError, match='could not all be collected: The run wrote no mesh with salas'):
        upload_realization_exe.run(
            'postgresql://db', 'project-id', 'scenario-id', 'realization-id', str(archive), '32613',
            'http://geoserver/rest/', 'http://public/rest/', 'admin', 'pass', 'upload'
        )

    realization.init.assert_called_once()
    # The finalize job does not run after a failed job: the realization's own status is set here, with the reason
    assert realization.set_status.call_args_list == [
        mock.call('upload', Realization.STATUS_ERROR),
        mock.call(Realization.ROOT_STATUS_KEY, Realization.STATUS_FAILED),
    ]
    realization.set_attribute.assert_called_once_with(
        'upload_error', f'The output of the run in "salas.in" could not all be collected: {problem}'
    )
    session.commit.assert_called_once()


def test_record_failure_after_an_error_that_left_the_session_unusable():
    """A failed flush during init leaves the session unusable: it is rolled back and the realization read again, so
    the realization is still marked failed instead of staying Pending."""
    stale, fresh = mock.MagicMock(), mock.MagicMock()
    session = mock.MagicMock()
    session.commit.side_effect = [RuntimeError('This Session\'s transaction has been rolled back'), None]
    session.query.return_value.get.return_value = fresh

    record_failure(session, stale, 'realization-id', 'upload', ValueError('duplicate key'))

    session.rollback.assert_called_once()
    session.query.return_value.get.assert_called_once_with('realization-id')
    assert fresh.set_status.call_args_list == [
        mock.call('upload', Realization.STATUS_ERROR),
        mock.call(Realization.ROOT_STATUS_KEY, Realization.STATUS_FAILED),
    ]
    fresh.set_attribute.assert_called_once_with('upload_error', 'duplicate key')
    assert session.commit.call_count == 2
