from types import SimpleNamespace

import pytest

from tethysapp.tribs.condor_workflows.executables.upload_realization_exe import check_collected_output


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
