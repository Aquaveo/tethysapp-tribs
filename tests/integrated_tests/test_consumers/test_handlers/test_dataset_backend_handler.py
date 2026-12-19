import threading
import uuid
from pathlib import Path

import pytest

from tribs_adapter.resources import Dataset, Scenario, Realization
from tethysapp.tribs.consumers.backend_actions import BackendActions
from tethysapp.tribs.consumers.exc import UserError
from tethysapp.tribs.consumers.handlers.resource_backend_handler import UNEXPECTED_ERROR_MESSAGE
from tethysapp.tribs.consumers.handlers.dataset_backend_handler import _read_basin_series, _read_point_series, \
    linked_to_text, visualization_hint
from tethysapp.tribs.consumers.handlers import dataset_backend_handler


def _get_project_file_collections(session, project):
    return project.file_database_client.instance.collections


def _get_project_file_database(session, project):
    return project.file_database_client


def _get_file_collection(session, dataset):
    return dataset.file_collection_client


def _delete_file_collection(session, dataset):
    dataset.file_collection_client.delete()


def _linked_scenarios(session, dataset):
    return dataset.linked_scenarios


def _linked_realizations(session, dataset):
    return dataset.linked_realizations


def _get_dataset(session, dataset_id):
    return session.query(Dataset).get(dataset_id)


def _get_project(session, dataset):
    return dataset.project


def _create_and_link_scenario(session, dataset):
    # Create a scenario and link it to test it prevents the dataset from being deleted
    scenario = Scenario(name="test-dataset-remove-link-scenario")
    scenario.project = dataset.project
    session.add(scenario)
    session.commit()
    dataset.add_link(scenario)
    session.commit()
    assert len(dataset.linked_scenarios) == 1
    assert scenario in dataset.linked_scenarios
    return scenario


def _create_and_link_realization(session, dataset, scenario):
    # Create a realization and link it to test it prevents the dataset from being deleted
    realization = Realization(name="test-dataset-remove-link-realization")
    realization.scenario = scenario
    session.add(realization)
    session.commit()
    dataset.add_link(realization)
    session.commit()
    assert len(dataset.linked_realizations) == 1
    assert realization in dataset.linked_realizations
    assert realization in scenario.realizations
    return realization


@pytest.mark.asyncio
async def test_dataset_receive_data(a_session, a_dataset_with_files, make_communicator, tribsutils):
    action_id = str(uuid.uuid4())
    dataset = a_dataset_with_files
    project = await a_session.run_sync(_get_project, dataset)
    async with make_communicator(project.id) as communicator:
        await communicator.send_json_to(
            {
                "action": {
                    "id": action_id,
                    "type": BackendActions.DATASET_DATA,
                },
                "payload": {
                    "id": str(dataset.id)
                }
            }
        )
        response = await communicator.receive_json_from()
        assert response["action"]["type"] == BackendActions.DATASET_DATA
        payload = response["payload"]
        assert payload["id"] == str(dataset.id)
        assert payload["type"] == dataset.type
        assert payload == await tribsutils.a_expected_payload(a_session, dataset, from_action=action_id)


@pytest.mark.asyncio
async def test_dataset_receive_delete(
    a_session, a_dataset_with_files, make_communicator, mock_get_spatial_manager, tribsutils
):
    action_id = str(uuid.uuid4())
    dataset = a_dataset_with_files
    project = await a_session.run_sync(_get_project, dataset)

    fc = await a_session.run_sync(_get_file_collection, dataset)
    fc_path = fc.path
    fc_id = fc.instance.id
    assert fc_id is not None
    assert Path(fc_path).exists() is True

    async with make_communicator(project.id) as communicator:
        await communicator.send_json_to(
            {
                "action": {
                    "id": action_id,
                    "type": BackendActions.DATASET_DELETE,
                },
                "payload": {
                    "id": str(dataset.id)
                }
            }
        )
        response1 = await communicator.receive_json_from()
        assert response1["action"]["type"] == BackendActions.DATASET_PROCESSING_PROGRESS
        payload1 = response1["payload"]
        progress1 = payload1["progress"]
        assert progress1["forActionId"] == action_id
        assert progress1["status"] == Dataset.STATUS_PROCESSING
        assert progress1["message"] == 'Deleting dataset "Test Dataset", please wait.'

        response2 = await communicator.receive_json_from()
        assert response2["action"]["type"] == BackendActions.DATASET_PROCESSING_PROGRESS
        payload2 = response2["payload"]
        progress2 = payload2["progress"]
        assert progress2["forActionId"] == action_id
        assert progress2["status"] == Dataset.STATUS_COMPLETE
        assert progress2["message"] == f'Deleted dataset "{dataset.name}".'

        response3 = await communicator.receive_json_from()
        assert response3["action"]["type"] == BackendActions.DATASET_DELETE
        payload3 = response3["payload"]
        assert payload3 == {"id": str(dataset.id)}

    # Verify dataset and file collections were deleted
    q_dataset = await a_session.run_sync(_get_dataset, payload3["id"])
    assert q_dataset is None
    assert Path(fc_path).exists() is False


@pytest.mark.asyncio
async def test_dataset_receive_delete_linked_scenario(
    a_session, a_dataset_with_files, make_communicator, mock_get_spatial_manager, tribsutils
):
    action_id = str(uuid.uuid4())
    dataset = a_dataset_with_files
    dataset_id = str(dataset.id)
    project = await a_session.run_sync(_get_project, dataset)

    fc = await a_session.run_sync(_get_file_collection, dataset)
    fc_path = fc.path
    fc_id = fc.instance.id
    assert fc_id is not None
    assert Path(fc_path).exists() is True

    # Link a scenario to the dataset to test that it prevents the dataset from being deleted
    scenario = await a_session.run_sync(_create_and_link_scenario, dataset)
    scenario_id = str(scenario.id)

    async with make_communicator(project.id) as communicator:
        await communicator.send_json_to(
            {
                "action": {
                    "id": action_id,
                    "type": BackendActions.DATASET_DELETE,
                },
                "payload": {
                    "id": str(dataset.id)
                }
            }
        )
        response = await communicator.receive_json_from()
        assert response["action"]["type"] == BackendActions.MESSAGE_ERROR
        payload = response["payload"]
        assert payload == {
            'details': {
                'dataset_id': dataset_id,
                'linked_realizations': [],
                'linked_scenarios': [scenario_id],
            },
            'message':
                f'Dataset "{dataset.name}" cannot be deleted because it is linked '
                'to scenario "test-dataset-remove-link-scenario".',
            'received': {
                'action': {
                    'id': action_id,
                    'type': 'DATASET_DELETE',
                },
                'payload': {
                    'id': dataset_id,
                },
            },
        }

    # Verify dataset and file collections were not deleted
    q_dataset = await a_session.run_sync(_get_dataset, payload["details"]["dataset_id"])
    assert q_dataset is not None
    assert Path(fc_path).exists() is True
    q_linked_datasets = await a_session.run_sync(_linked_scenarios, q_dataset)
    assert len(q_linked_datasets) == 1


@pytest.mark.asyncio
async def test_dataset_receive_delete_linked_realization(
    a_session, a_dataset_with_files, make_communicator, tribsutils, mock_get_spatial_manager
):
    action_id = str(uuid.uuid4())
    dataset = a_dataset_with_files
    dataset_id = str(dataset.id)
    project = await a_session.run_sync(_get_project, dataset)

    fc = await a_session.run_sync(_get_file_collection, dataset)
    fc_path = fc.path
    fc_id = fc.instance.id
    assert fc_id is not None
    assert Path(fc_path).exists() is True

    # Link a scenario to the dataset to test that it prevents the dataset from being deleted
    scenario = await a_session.run_sync(_create_and_link_scenario, dataset)
    scenario_id = str(scenario.id)

    # Link a realization to the dataset to test that it prevents the dataset from being deleted
    realization = await a_session.run_sync(_create_and_link_realization, dataset, scenario)
    realization_id = str(realization.id)

    async with make_communicator(project.id) as communicator:
        await communicator.send_json_to(
            {
                "action": {
                    "id": action_id,
                    "type": BackendActions.DATASET_DELETE,
                },
                "payload": {
                    "id": str(dataset.id)
                }
            }
        )
        response = await communicator.receive_json_from()
        assert response["action"]["type"] == BackendActions.MESSAGE_ERROR
        payload = response["payload"]
        assert payload == {
            'details':
                {
                    'dataset_id': dataset_id,
                    'linked_realizations': [realization_id],
                    'linked_scenarios': [scenario_id],
                },
            'message':
                f'Dataset "{dataset.name}" cannot be deleted because it is linked '
                'to scenario "test-dataset-remove-link-scenario" and realization "test-dataset-remove-link-realization".',  # noqa: E501
            'received': {
                'action': {
                    'id': action_id,
                    'type': 'DATASET_DELETE',
                },
                'payload': {
                    'id': dataset_id,
                },
            },  # noqa: E122
        }

    # Verify dataset and file collections were not deleted
    q_dataset = await a_session.run_sync(_get_dataset, payload["details"]["dataset_id"])
    assert q_dataset is not None
    assert Path(fc_path).exists() is True
    q_linked_scenarios = await a_session.run_sync(_linked_realizations, q_dataset)
    q_linked_realizations = await a_session.run_sync(_linked_realizations, q_dataset)
    assert len(q_linked_scenarios) == 1
    assert len(q_linked_realizations) == 1


@pytest.mark.asyncio
async def test_dataset_receive_delete_viz_exception(
    a_session, a_dataset_with_files, make_communicator, mock_get_spatial_manager, mocker, tribsutils
):
    mocker.patch(
        'tethysapp.tribs.consumers.handlers.dataset_backend_handler.Dataset.remove_visualization',
        side_effect=Exception('Test Exception')
    )
    mock_log = mocker.patch('tethysapp.tribs.consumers.handlers.dataset_backend_handler.log')

    action_id = str(uuid.uuid4())
    dataset = a_dataset_with_files
    project = await a_session.run_sync(_get_project, dataset)
    fc = await a_session.run_sync(_get_file_collection, dataset)
    fc_path = fc.path
    fc_id = fc.instance.id
    assert fc_id is not None
    assert Path(fc_path).exists() is True

    async with make_communicator(project.id) as communicator:
        await communicator.send_json_to(
            {
                "action": {
                    "id": action_id,
                    "type": BackendActions.DATASET_DELETE,
                },
                "payload": {
                    "id": str(dataset.id)
                }
            }
        )
        response1 = await communicator.receive_json_from()
        assert response1["action"]["type"] == BackendActions.DATASET_PROCESSING_PROGRESS
        payload1 = response1["payload"]
        progress1 = payload1["progress"]
        assert progress1["forActionId"] == action_id
        assert progress1["status"] == Dataset.STATUS_PROCESSING
        assert progress1["message"] == 'Deleting dataset "Test Dataset", please wait.'

        response2 = await communicator.receive_json_from()
        assert response2["action"]["type"] == BackendActions.DATASET_PROCESSING_PROGRESS
        payload2 = response2["payload"]
        progress2 = payload2["progress"]
        assert progress2["forActionId"] == action_id
        assert progress2["status"] == Dataset.STATUS_COMPLETE
        assert progress2["message"] == f'Deleted dataset "{dataset.name}".'

        response3 = await communicator.receive_json_from()
        assert response3["action"]["type"] == BackendActions.DATASET_DELETE
        payload3 = response3["payload"]
        assert payload3 == {"id": str(dataset.id)}

    # Verify dataset and file collections were deleted
    q_dataset = await a_session.run_sync(_get_dataset, payload3["id"])
    assert q_dataset is None
    assert Path(fc_path).exists() is False
    mock_log.exception.assert_called_once_with(
        f'Failed to remove visualization for dataset with ID: "{payload3["id"]}". Test Exception'
    )


@pytest.mark.asyncio
async def test_dataset_receive_delete_no_file_collection(
    a_session, a_dataset_with_files, make_communicator, mock_get_spatial_manager, mocker, tribsutils
):
    mock_log = mocker.patch('tethysapp.tribs.consumers.handlers.dataset_backend_handler.log')
    action_id = str(uuid.uuid4())
    dataset = a_dataset_with_files
    project = await a_session.run_sync(_get_project, dataset)
    fc = await a_session.run_sync(_get_file_collection, dataset)
    fc_path = fc.path
    fc_id = fc.instance.id
    assert fc_id is not None
    assert Path(fc_path).exists() is True

    # delete the file collection before deleting the dataset
    await a_session.run_sync(_delete_file_collection, dataset)

    async with make_communicator(project.id) as communicator:
        await communicator.send_json_to(
            {
                "action": {
                    "id": action_id,
                    "type": BackendActions.DATASET_DELETE,
                },
                "payload": {
                    "id": str(dataset.id)
                }
            }
        )
        response1 = await communicator.receive_json_from()
        assert response1["action"]["type"] == BackendActions.DATASET_PROCESSING_PROGRESS
        payload1 = response1["payload"]
        progress1 = payload1["progress"]
        assert progress1["forActionId"] == action_id
        assert progress1["status"] == Dataset.STATUS_PROCESSING
        assert progress1["message"] == 'Deleting dataset "Test Dataset", please wait.'

        response2 = await communicator.receive_json_from()
        assert response2["action"]["type"] == BackendActions.DATASET_PROCESSING_PROGRESS
        payload2 = response2["payload"]
        progress2 = payload2["progress"]
        assert progress2["forActionId"] == action_id
        assert progress2["status"] == Dataset.STATUS_COMPLETE
        assert progress2["message"] == f'Deleted dataset "{dataset.name}".'

        response3 = await communicator.receive_json_from()
        assert response3["action"]["type"] == BackendActions.DATASET_DELETE
        payload3 = response3["payload"]
        assert payload3 == {"id": str(dataset.id)}

    # Verify dataset and file collections were deleted
    q_dataset = await a_session.run_sync(_get_dataset, payload3["id"])
    assert q_dataset is None
    assert Path(fc_path).exists() is False
    mock_log.warning.assert_called_once_with(
        f"File collection for dataset with ID: '{payload3['id']}' was already deleted. Skipping..."
    )


@pytest.mark.asyncio
async def test_dataset_receive_delete_other_file_collection_error(
    a_session, a_dataset_with_files, make_communicator, mock_get_spatial_manager, mocker, tribsutils
):
    mock_log = mocker.patch('tethysapp.tribs.consumers.handlers.resource_backend_handler.log')
    action_id = str(uuid.uuid4())
    dataset = a_dataset_with_files
    project = await a_session.run_sync(_get_project, dataset)
    dataset_id = str(dataset.id)
    fc = await a_session.run_sync(_get_file_collection, dataset)
    fc_path = fc.path
    fc_id = fc.instance.id
    assert fc_id is not None
    assert Path(fc_path).exists() is True

    mock_fcc = mocker.patch('tribs_adapter.resources.dataset.Dataset.file_collection_client')
    mock_fcc.delete.side_effect = AttributeError('Test Exception')
    mock_fcc.path = fc_path
    async with make_communicator(project.id) as communicator:
        await communicator.send_json_to(
            {
                "action": {
                    "id": action_id,
                    "type": BackendActions.DATASET_DELETE,
                },
                "payload": {
                    "id": dataset_id
                }
            }
        )
        response1 = await communicator.receive_json_from()
        assert response1["action"]["type"] == BackendActions.DATASET_PROCESSING_PROGRESS
        payload1 = response1["payload"]
        progress1 = payload1["progress"]
        assert progress1["forActionId"] == action_id
        assert progress1["status"] == Dataset.STATUS_PROCESSING
        assert progress1["message"] == 'Deleting dataset "Test Dataset", please wait.'

        response2 = await communicator.receive_json_from()
        assert response2["action"]["type"] == BackendActions.MESSAGE_ERROR
        payload2 = response2["payload"]
        assert payload2["message"] == 'Something went wrong. Try again, and reload the page if it keeps happening.'

    mock_log.exception.assert_called_once_with(
        f"An unexpected error occurred while handling action: {{'id': '{action_id}', 'type': 'DATASET_DELETE'}}"
    )


@pytest.mark.asyncio
async def test_dataset_receive_create_wms(
    a_session, a_empty_project, make_communicator, tribsutils, mock_get_spatial_manager, mock_get_uploads_dir, mocker,
    tmp_path, test_files
):
    action_id = str(uuid.uuid4())
    project = a_empty_project
    dataset_files = (test_files / 'backend' / 'datasets' / 'ascii_raster' / 'p0531200418.txt', )
    await mock_get_uploads_dir(project.id, action_id, dataset_files)

    async with make_communicator(project.id) as communicator:
        datasets = await tribsutils.a_get_datasets(a_session, project)
        assert len(datasets) == 0
        data = {
            "name": "This is a new raster dataset",
            "description": "Look how new the raster dataset is.",
            "dataset_type": Dataset.DatasetTypes.RASTER_CONT_ASCII,
            "srid": "32613",
        }
        await communicator.send_json_to(
            {
                "action": {
                    "id": action_id,
                    "type": BackendActions.DATASET_CREATE,
                },
                "payload": data,
            }
        )
        # Processing update: processing
        response1 = await communicator.receive_json_from()
        assert response1["action"]["type"] == BackendActions.DATASET_PROCESSING_PROGRESS
        payload1 = response1["payload"]
        progress1 = payload1["progress"]
        assert progress1["forActionId"] == action_id
        assert progress1["status"] == "Processing"
        assert progress1["message"] == 'Generating visualization for "This is a new raster dataset", please wait.'

        # Processing update: complete
        response2 = await communicator.receive_json_from()
        assert response2["action"]["type"] == BackendActions.DATASET_PROCESSING_PROGRESS
        payload2 = response2["payload"]
        progress2 = payload2["progress"]
        assert progress2["forActionId"] == action_id
        assert progress2["status"] == "Complete"
        assert progress2["message"] == 'Finished generating visualization for "This is a new raster dataset".'

        # Dataset data
        response3 = await communicator.receive_json_from()
        assert response3["action"]["type"] == BackendActions.DATASET_DATA
        payload3 = response3["payload"]
        assert payload3["name"] == data["name"]
        assert payload3["description"] == data["description"]
        assert tribsutils.is_uuid4(payload3["id"])
        assert payload3["created_by"] == "unknown"
        post_datasets = await tribsutils.a_get_datasets(a_session, project)
        assert len(post_datasets) == 1
        assert payload3 == await tribsutils.a_expected_payload(a_session, post_datasets[0], from_action=action_id)
        assert payload3["viz"] is not None
        print(payload3["viz"])
        assert payload3["viz"] == {
            'type': 'wms',
            'url': 'http://test.mock:8080/geoserver/wms/',
            'layer': f'tribs:{payload3["id"]}',
            'legend':
                [
                    f'http://test.mock:8080/geoserver/wms/?REQUEST=GetLegendGraphic&VERSION=1.0.0&FORMAT'
                    f'=image/png&WIDTH=20&HEIGHT=20&LAYER=tribs:{payload3["id"]}',
                ],
            'extent': [-107.0, 38.0, -106.0, 39.0],
            'origin': None,
            'env_str':
                'val_no_data:-9999.0;val0:0.0;val1:0.0;val2:0.0;val3:0.0;val4:0.0;'
                'val5:0.0;val6:1.0;val7:1.0;val8:1.0;val9:1.0;val10:1.0',
        }


@pytest.mark.asyncio
async def test_dataset_receive_create_tin(
    a_session, a_empty_project, make_communicator, tribsutils, mock_get_spatial_manager, mock_get_uploads_dir, mocker,
    tmp_path, test_files
):
    action_id = str(uuid.uuid4())
    project = a_empty_project
    dataset_files = (test_files / 'backend' / 'datasets' / 'mesh').glob('salas.*')
    await mock_get_uploads_dir(project.id, action_id, dataset_files)

    async with make_communicator(project.id) as communicator:
        datasets = await tribsutils.a_get_datasets(a_session, project)
        assert len(datasets) == 0
        data = {
            "name": "This is a new tin dataset",
            "description": "Look how new the tin dataset is.",
            "dataset_type": Dataset.DatasetTypes.TRIBS_TIN,
            "srid": "32613",
        }
        await communicator.send_json_to(
            {
                "action": {
                    "id": action_id,
                    "type": BackendActions.DATASET_CREATE,
                },
                "payload": data,
            }
        )
        # Processing update: processing
        response1 = await communicator.receive_json_from()
        assert response1["action"]["type"] == BackendActions.DATASET_PROCESSING_PROGRESS
        payload1 = response1["payload"]
        progress1 = payload1["progress"]
        assert progress1["forActionId"] == action_id
        assert progress1["status"] == "Processing"
        assert progress1["message"] == 'Generating visualization for "This is a new tin dataset", please wait.'

        # Processing update: complete
        response2 = await communicator.receive_json_from()
        assert response2["action"]["type"] == BackendActions.DATASET_PROCESSING_PROGRESS
        payload2 = response2["payload"]
        progress2 = payload2["progress"]
        assert progress2["forActionId"] == action_id
        assert progress2["status"] == "Complete"
        assert progress2["message"] == 'Finished generating visualization for "This is a new tin dataset".'

        # Dataset data
        response3 = await communicator.receive_json_from()
        assert response3["action"]["type"] == BackendActions.DATASET_DATA
        payload3 = response3["payload"]
        assert payload3["name"] == data["name"]
        assert payload3["description"] == data["description"]
        assert tribsutils.is_uuid4(payload3["id"])
        assert payload3["created_by"] == "unknown"
        post_datasets = await tribsutils.a_get_datasets(a_session, project)
        assert len(post_datasets) == 1
        assert payload3 == await tribsutils.a_expected_payload(a_session, post_datasets[0], from_action=action_id)
        assert payload3["viz"] is not None
        print(payload3["viz"])
        fdb = await a_session.run_sync(_get_project_file_database, project)
        fdb_id = str(fdb.instance.id)
        fc = await a_session.run_sync(_get_file_collection, post_datasets[0])
        fc_id = str(fc.instance.id)
        f_id = str(post_datasets[0].id)
        gltf_url = f'{fdb_id}/{fc_id}/gltf/{f_id}-salas.glb'
        legend_url = f'{fdb_id}/{fc_id}/gltf/{f_id}-salas_legend.png'
        assert payload3["viz"] == {
            'type':
                'gltf',
            'url': [gltf_url],
            'extent':
                pytest.approx([-106.60003268693941, 34.29129978075136, -106.56766128437329, 34.331757077410224]),
            'legend': [legend_url],
            'origin':
                pytest.approx([-106.58421362030992, 34.309707781406104, 1960.196533203125]),
            # A bare TIN has a single, time-independent 'Elevation' variable, colored over its elevation range
            'variables':
                [
                    {
                        'name': 'Elevation',
                        # not in the output variable table: raw name, no units, no tier, no conversion
                        'label': 'Elevation',
                        'units': None,
                        'tier': None,
                        'description': '',
                        'factor': 1.0,
                        'start': None,
                        'end': None,
                        'step_hours': None,
                        'min': pytest.approx(1868.0003662109375),
                        'max': pytest.approx(2167.0),
                        'timesteps': [{
                            'hours': None,
                            'time': None,
                            'url': gltf_url,
                            'legend': legend_url
                        }],
                    }
                ],
        }


@pytest.mark.asyncio
async def test_dataset_receive_create_generate_viz_error(
    a_session, a_empty_project, make_communicator, tribsutils, mock_get_spatial_manager, mock_get_uploads_dir, mocker,
    tmp_path, test_files
):
    action_id = str(uuid.uuid4())
    project = a_empty_project
    datasets = await tribsutils.a_get_datasets(a_session, project)
    num_dataset = len(datasets)
    project_fcs = await a_session.run_sync(_get_project_file_collections, project)
    num_fcs = len(project_fcs)
    mock_log = mocker.patch('tethysapp.tribs.consumers.handlers.resource_backend_handler.log')
    dataset_files = (test_files / 'backend' / 'datasets' / 'ascii_raster' / 'p0531200418.txt', )
    await mock_get_uploads_dir(project.id, action_id, dataset_files)

    # Mock dataset.generate_visualization() to raise an exception
    mocker.patch(
        'tribs_adapter.resources.dataset.Dataset.generate_visualization',
        side_effect=Exception('Generate Visualization Test Exception')
    )

    async with make_communicator(project.id) as communicator:
        assert num_dataset == 0
        data = {
            "name": "This is a new dataset",
            "description": "Look how new the dataset is.",
            "dataset_type": Dataset.DatasetTypes.RASTER_CONT_ASCII,
            "srid": "32613",
        }
        await communicator.send_json_to(
            {
                "action": {
                    "id": action_id,
                    "type": BackendActions.DATASET_CREATE,
                },
                "payload": data,
            }
        )
        # Processing update: processing
        response1 = await communicator.receive_json_from()
        assert response1["action"]["type"] == BackendActions.DATASET_PROCESSING_PROGRESS
        payload1 = response1["payload"]
        progress1 = payload1["progress"]
        assert progress1["forActionId"] == action_id
        assert progress1["status"] == "Processing"
        assert progress1["message"] == 'Generating visualization for "This is a new dataset", please wait.'

        # Processing update: error
        response2 = await communicator.receive_json_from()
        assert response2["action"]["type"] == BackendActions.DATASET_PROCESSING_PROGRESS
        payload2 = response2["payload"]
        progress2 = payload2["progress"]
        assert progress2["forActionId"] == action_id
        assert progress2["status"] == "Error"
        assert progress2["message"] == 'Couldn\'t add "This is a new dataset": its map layer could not be made.'
        assert progress2["details"] == \
            'Check that each file is an ESRI ASCII grid and that the spatial reference is correct.'

        # No second error message: the browser has been told
        assert await communicator.receive_nothing()

    mock_log.exception.assert_called_once_with(
        f'DATASET_CREATE action "{action_id}" failed: '
        'Couldn\'t add "This is a new dataset": its map layer could not be made.'
    )
    post_datasets = await tribsutils.a_get_datasets(a_session, project)
    assert len(post_datasets) == num_dataset  # New dataset was deleted
    post_project_fcs = await a_session.run_sync(_get_project_file_collections, project)
    assert len(post_project_fcs) == num_fcs  # new fc was deleted


@pytest.mark.asyncio
async def test_dataset_receive_update(a_session, a_dataset_with_files, make_communicator, tribsutils):
    action_id = str(uuid.uuid4())
    dataset = a_dataset_with_files
    project = await a_session.run_sync(_get_project, dataset)
    async with make_communicator(project.id) as communicator:
        assert dataset.name == 'Test Dataset'
        assert dataset.description == 'Initialized Dataset with Files.'
        data = {
            "id": str(dataset.id),
            "name": "updated name",
            "description": "changed description",
            "attributes":
                {
                    "foo": "bar",
                    "color_ramp": "viridis",  # user-selected mesh color ramp, persisted as a plain attribute
                    "dataset_type": "garbage",  # dataset_type is handled separately
                },
            "dataset_type": Dataset.DatasetTypes.TRIBS_POINTS,
            'status': 'Dirty',
        }
        await communicator.send_json_to(
            {
                "action": {
                    "id": action_id,
                    "type": BackendActions.DATASET_UPDATE,
                },
                "payload": data,
            }
        )
        response = await communicator.receive_json_from()
        assert response["action"]["type"] == BackendActions.DATASET_DATA
        payload = response["payload"]
        assert payload["id"] == data["id"]
        assert payload["name"] == data["name"]
        assert payload["description"] == data["description"]
        assert payload["status"] == data["status"]
        assert payload["attributes"]["foo"] == data["attributes"]["foo"]
        assert payload["attributes"]["color_ramp"] == "viridis"
        assert "dataset_type" not in payload["attributes"]  # dataset_type should be moved out of attributes
        assert payload["dataset_type"] == data["dataset_type"]


@pytest.mark.asyncio
async def test_dataset_receive_update_invalid_status(
    a_session, a_dataset_with_files, make_communicator, mocker, tribsutils
):
    action_id = str(uuid.uuid4())
    dataset = a_dataset_with_files
    project = await a_session.run_sync(_get_project, dataset)
    mock_log = mocker.patch('tethysapp.tribs.consumers.handlers.dataset_backend_handler.log')
    async with make_communicator(project.id) as communicator:
        assert dataset.name == 'Test Dataset'
        assert dataset.description == 'Initialized Dataset with Files.'
        data = {
            "id": str(dataset.id),
            "name": "updated name",
            "description": "changed description",
            "attributes": {
                "foo": "bar",
                "dataset_type": "garbage",  # readonly attr dataset_type is handled separately
            },
            "dataset_type": Dataset.DatasetTypes.TRIBS_POINTS,
            'status': 'Not A Real Status',  # Status DNE
        }
        await communicator.send_json_to(
            {
                "action": {
                    "id": action_id,
                    "type": BackendActions.DATASET_UPDATE,
                },
                "payload": data,
            }
        )
        response = await communicator.receive_json_from()
        assert response["action"]["type"] == BackendActions.DATASET_DATA
        payload = response["payload"]
        assert payload["id"] == data["id"]
        assert payload["name"] == data["name"]
        assert payload["description"] == data["description"]
        assert payload["status"] is None
        assert payload["attributes"]["foo"] == data["attributes"]["foo"]
        assert "dataset_type" not in payload["attributes"]  # dataset_type should be moved out of attributes
        assert payload["dataset_type"] == data["dataset_type"]
        mock_log.warning.assert_called_with(
            f'Invalid status "{data["status"]}" for Dataset with ID: "{data["id"]}", skipping...'
        )


@pytest.mark.asyncio
async def test_dataset_receive_duplicate(
    a_session, a_dataset_with_files, make_communicator, test_files, tribsutils, mock_get_spatial_manager
):
    action_id = str(uuid.uuid4())
    dataset = a_dataset_with_files
    project = await a_session.run_sync(_get_project, dataset)
    og_fcc = await a_session.run_sync(_get_file_collection, dataset)
    og_fc_id = og_fcc.instance.id

    async with make_communicator(project.id) as communicator:
        await communicator.send_json_to(
            {
                "action": {
                    "id": action_id,
                    "type": BackendActions.DATASET_DUPLICATE,
                },
                "payload": {
                    "id": str(dataset.id),
                }
            }
        )
        # Processing update: processing
        response1 = await communicator.receive_json_from()
        assert response1["action"]["type"] == BackendActions.DATASET_PROCESSING_PROGRESS
        payload1 = response1["payload"]
        progress1 = payload1["progress"]
        assert progress1["forActionId"] == action_id
        assert progress1["status"] == "Processing"
        assert progress1["message"] == 'Generating visualization for "Test Dataset (1)", please wait.'

        # Processing update: complete
        response2 = await communicator.receive_json_from()
        assert response2["action"]["type"] == BackendActions.DATASET_PROCESSING_PROGRESS
        payload2 = response2["payload"]
        progress2 = payload2["progress"]
        assert progress2["forActionId"] == action_id
        assert progress2["status"] == "Complete"
        assert progress2["message"] == 'Finished generating visualization for "Test Dataset (1)".'

        # Dataset data
        response3 = await communicator.receive_json_from()
        assert response3["action"]["type"] == BackendActions.DATASET_DATA
        payload3 = response3["payload"]
        assert tribsutils.is_uuid4(payload3["id"])
        assert payload3["id"] != str(dataset.id)
        assert payload3["date_created"] != dataset.date_created.isoformat()
        assert payload3["type"] == dataset.type
        assert payload3["name"] == f"{dataset.name} (1)"
        assert payload3["description"] == dataset.description
        assert payload3["dataset_type"] == dataset.dataset_type
        # TODO: Verify file collections have the same contents but are different
        dup_dataset = await a_session.run_sync(_get_dataset, payload3["id"])
        assert isinstance(dup_dataset, Dataset)
        dup_fcc = await a_session.run_sync(_get_file_collection, dup_dataset)
        assert dup_fcc.instance is not None
        assert dup_fcc.instance.id is not None
        assert dup_fcc.instance.id != og_fc_id
        assert Path(dup_fcc.path).exists() is True
        assert og_fcc.path != dup_fcc.path


@pytest.mark.asyncio
async def test_dataset_receive_timeseries_not_pixel(a_session, a_dataset_with_files, make_communicator, tribsutils):
    action_id = str(uuid.uuid4())
    dataset = a_dataset_with_files
    project = await a_session.run_sync(_get_project, dataset)
    async with make_communicator(project.id) as communicator:
        await communicator.send_json_to(
            {
                "action": {
                    "id": action_id,
                    "type": BackendActions.DATASET_GET_PIXEL_TIMESERIES,
                },
                "payload": {
                    "id": str(dataset.id),
                    "point_id": 72,
                    "variable": "Nf_mm",
                }
            }
        )
        response = await communicator.receive_json_from()
        assert response["action"]["type"] == BackendActions.MESSAGE_ERROR
        payload = response["payload"]
        assert payload == {
            'message': 'Only node output and streamflow layers have time series at a point.',
            'received':
                {
                    'action': {
                        'id': action_id,
                        'type': 'DATASET_GET_PIXEL_TIMESERIES',
                    },
                    'payload': {
                        'id': str(dataset.id),
                        'point_id': 72,
                        'variable': 'Nf_mm',
                    },
                },
            'details': None,
        }


@pytest.mark.asyncio
async def test_dataset_receive_timeseries_bad_point_id(
    a_session, a_pixel_dataset_with_files, make_communicator
):  # TODO
    action_id = str(uuid.uuid4())
    dataset = a_pixel_dataset_with_files
    project = await a_session.run_sync(_get_project, dataset)
    async with make_communicator(project.id) as communicator:
        await communicator.send_json_to(
            {
                "action": {
                    "id": action_id,
                    "type": BackendActions.DATASET_GET_PIXEL_TIMESERIES,
                },
                "payload": {
                    "id": str(dataset.id),
                    "point_id": 999999,
                    "variable": "Nf_mm",
                }
            }
        )
        response = await communicator.receive_json_from()
        assert response["action"]["type"] == BackendActions.MESSAGE_ERROR
        payload = response["payload"]
        assert payload == {
            'message': 'There is no time series for node 999999 in this layer.',
            'received':
                {
                    'action': {
                        'id': action_id,
                        'type': 'DATASET_GET_PIXEL_TIMESERIES',
                    },
                    'payload': {
                        'id': str(dataset.id),
                        'point_id': 999999,
                        'variable': 'Nf_mm',
                    },
                },
            'details': None,
        }


@pytest.mark.asyncio
async def test_dataset_receive_timeseries(a_session, a_pixel_dataset_with_files, make_communicator):  # TODO
    action_id = str(uuid.uuid4())
    dataset = a_pixel_dataset_with_files
    project = await a_session.run_sync(_get_project, dataset)
    point_id = 72
    variable = 'Nf_mm'

    async with make_communicator(project.id) as communicator:
        await communicator.send_json_to(
            {
                "action": {
                    "id": action_id,
                    "type": BackendActions.DATASET_GET_PIXEL_TIMESERIES,
                },
                "payload": {
                    "id": str(dataset.id),
                    "point_id": point_id,
                    "variable": variable,
                }
            }
        )
        response = await communicator.receive_json_from()
        assert response["action"]["type"] == BackendActions.DATASET_GET_PIXEL_TIMESERIES
        payload = response["payload"]
        assert payload == {
            'x': [0.0, 1.0, 2.0, 3.0, 4.0, 5.0, 6.0, 7.0, 8.0, 9.0, 10.0],
            'y': [0.0, 0.0, 0.0, 0.0, 18.3, 57.7, 88.2, 106.9, 118.7, 127.5, 134.6],
            # What was asked for, so the frontend can tell which request a reply answers
            'dataset_id': str(dataset.id),
            'point_id': point_id,
            # Pixel variables are not in the output variable table: raw name, units from the header token
            'name': 'Nf_mm',
            'label': 'Nf',
            'units': 'mm',
        }


def test_plot_values_sends_none_for_values_json_cannot_carry():
    from tethysapp.tribs.consumers.handlers.dataset_backend_handler import _plot_values
    assert _plot_values([1.5, float('nan'), float('inf'), 0.0]) == [1.5, None, None, 0.0]


def test_plot_values_of_a_column_of_a_file_are_plain_numbers():
    """What goes into the JSON message: floats, whatever the rows of the column are numbered (a basin series has
    lost its last rows) and whatever numbers it holds."""
    import pandas as pd
    from tethysapp.tribs.consumers.handlers.dataset_backend_handler import _plot_values
    column = pd.Series([1, 2.5, float('-inf'), 4], index=[3, 5, 7, 9])

    values = _plot_values(column * 2)

    assert values == [2.0, 5.0, None, 8.0]
    assert [type(value) for value in values] == [float, float, type(None), float]


def _record_reader_threads(monkeypatch, reader_name):
    """Wrap a file reader of the dataset handler so that it notes the thread it runs on: the list it returns."""
    import threading
    from tethysapp.tribs.consumers.handlers import dataset_backend_handler
    threads = []
    reader = getattr(dataset_backend_handler, reader_name)

    def recording_reader(*args, **kwargs):
        threads.append(threading.current_thread())
        return reader(*args, **kwargs)

    monkeypatch.setattr(dataset_backend_handler, reader_name, recording_reader)
    return threads


@pytest.mark.asyncio
async def test_dataset_receive_point_timeseries_reads_the_file_off_the_event_loop(
    a_session, a_qout_dataset_with_files, make_communicator, monkeypatch
):
    """The file of a long run takes long to read: on the thread of the event loop it would hold up every user."""
    import threading
    threads = _record_reader_threads(monkeypatch, 'read_node_file')
    dataset = a_qout_dataset_with_files
    project = await a_session.run_sync(_get_project, dataset)
    async with make_communicator(project.id) as communicator:
        response = await _request_point_timeseries(communicator, dataset, 'Outlet', 'Qstrm_m3-s')

    assert response["payload"]['y'] == [0.5, 0.7, 0.6]
    assert len(threads) == 1 and threads[0] is not threading.current_thread()


@pytest.mark.asyncio
async def test_dataset_receive_basin_timeseries_reads_the_file_off_the_event_loop(
    a_session, a_mrf_dataset_with_files, make_communicator, monkeypatch
):
    import threading
    threads = _record_reader_threads(monkeypatch, 'read_basin_series')
    dataset = a_mrf_dataset_with_files
    project = await a_session.run_sync(_get_project, dataset)
    async with make_communicator(project.id) as communicator:
        payload = await _request_output_timeseries(communicator, dataset, 'MAP')

    assert len(payload['y']) == 700
    assert len(threads) == 1 and threads[0] is not threading.current_thread()


async def _request_point_timeseries(communicator, dataset, point_id, variable):
    await communicator.send_json_to(
        {
            "action": {
                "id": str(uuid.uuid4()),
                "type": BackendActions.DATASET_GET_PIXEL_TIMESERIES,
            },
            "payload": {
                "id": str(dataset.id),
                "point_id": point_id,
                "variable": variable,
            }
        }
    )
    return await communicator.receive_json_from()


@pytest.mark.asyncio
async def test_dataset_receive_timeseries_finds_the_file_by_the_node_in_it(
    a_session, a_pixel_dataset_with_files, make_communicator
):
    """examplebasin72.pixel ends in 2 and examplebasin1156.pixel in 56 and 6: none of them is the file of node 2, 56
    or 6. The node of a file is the one its rows name."""
    dataset = a_pixel_dataset_with_files
    project = await a_session.run_sync(_get_project, dataset)
    async with make_communicator(project.id) as communicator:
        for point_id in (2, 56, 6):
            response = await _request_point_timeseries(communicator, dataset, point_id, 'Nf_mm')
            assert response["action"]["type"] == BackendActions.MESSAGE_ERROR
            assert response["payload"]["message"] == f'There is no time series for node {point_id} in this layer.'

        response = await _request_point_timeseries(communicator, dataset, 1156, 'Nf_mm')
        assert response["action"]["type"] == BackendActions.DATASET_GET_PIXEL_TIMESERIES
        assert response["payload"]["point_id"] == 1156 and len(response["payload"]["y"]) > 0


@pytest.mark.asyncio
async def test_dataset_receive_timeseries_unknown_variable(a_session, a_pixel_dataset_with_files, make_communicator):
    dataset = a_pixel_dataset_with_files
    project = await a_session.run_sync(_get_project, dataset)
    async with make_communicator(project.id) as communicator:
        response = await _request_point_timeseries(communicator, dataset, 72, 'NoSuchVariable_mm')
        assert response["action"]["type"] == BackendActions.MESSAGE_ERROR
        assert response["payload"]["message"] == 'This layer has no "NoSuchVariable_mm" series.'


@pytest.mark.asyncio
async def test_dataset_receive_qout_timeseries_keeps_the_first_row_and_the_file_times(
    a_session, a_qout_dataset_with_files, make_communicator
):
    """A qout file has no units row: its first data row is part of the series, at the time the file gives it."""
    dataset = a_qout_dataset_with_files
    project = await a_session.run_sync(_get_project, dataset)
    async with make_communicator(project.id) as communicator:
        response = await _request_point_timeseries(communicator, dataset, 'Outlet', 'Qstrm_m3-s')
        assert response["action"]["type"] == BackendActions.DATASET_GET_PIXEL_TIMESERIES
        assert response["payload"] == {
            'x': [0.0625, 0.125, 0.1875],
            'y': [0.5, 0.7, 0.6],
            'dataset_id': str(dataset.id),
            'point_id': 'Outlet',
            'name': 'Qstrm_m3-s',
            'label': 'Streamflow',
            'units': 'm³/s',
        }


async def _request_output_timeseries(communicator, dataset, variable):
    action_id = str(uuid.uuid4())
    await communicator.send_json_to(
        {
            "action": {
                "id": action_id,
                "type": BackendActions.DATASET_GET_MRF_OR_RFT_TIMESERIES,
            },
            "payload": {
                "id": str(dataset.id),
                "variable": variable,
            }
        }
    )
    response = await communicator.receive_json_from()
    assert response["action"]["type"] == BackendActions.DATASET_GET_MRF_OR_RFT_TIMESERIES
    return response["payload"]


@pytest.mark.asyncio
async def test_dataset_receive_mrf_timeseries_labels_and_converts_sheet_variables(
    a_session, a_mrf_dataset_with_files, make_communicator, test_files
):
    """An mrf variable in the output variable table comes back with its friendly label and in display units; the older
    column name MGW is recognised as MDGW (depth to groundwater, mm in the file -> m)."""
    dataset = a_mrf_dataset_with_files
    project = await a_session.run_sync(_get_project, dataset)
    with open(test_files / 'backend' / 'datasets' / 'hyd' / 'salas0700_00.mrf') as f:
        header = f.readline().split('\t')
        f.readline()  # units row
        raw = [float(line.split()[header.index('MGW')]) for line in f if line.strip()]

    async with make_communicator(project.id) as communicator:
        payload = await _request_output_timeseries(communicator, dataset, 'MGW')
        assert (payload['name'], payload['label'], payload['units']) == ('MGW', 'Depth to Groundwater', 'm')
        assert payload['dataset_id'] == str(dataset.id) and 'point_id' not in payload
        # The file of this 700 hour run has 704 rows: the four written after the run's end are left off the plot
        # (the adapter's read_basin_series, which the map layer uses too)
        assert len(raw) == 704
        assert len(payload['y']) == len(payload['x']) == 700
        assert payload['y'] == pytest.approx([v / 1000 for v in raw[:700]])
        assert payload['x'][:3] == [1.0, 2.0, 3.0]
        assert payload['x'][-1] == 700.0

        # A variable without a conversion keeps its values; units come from the sheet
        payload = await _request_output_timeseries(communicator, dataset, 'MAP')
        assert (payload['label'], payload['units']) == ('Mean Areal Precipitation', 'mm/hr')


@pytest.mark.asyncio
async def test_dataset_receive_rft_timeseries_uses_the_units_row(
    a_session, a_rft_dataset_with_files, make_communicator
):
    """rft variables are not in the table: the raw name is the label and the units come from the file's units row."""
    dataset = a_rft_dataset_with_files
    project = await a_session.run_sync(_get_project, dataset)
    async with make_communicator(project.id) as communicator:
        payload = await _request_output_timeseries(communicator, dataset, 'Hsrf')
        assert (payload['name'], payload['label'], payload['units']) == ('Hsrf', 'Hsrf', 'm3/s')
        assert len(payload['y']) == len(payload['x']) > 0


def _link_realization_with_runtime(session, dataset, runtime):
    from tribs_adapter.io import tRIBSInput
    scenario = Scenario(name='test-basin-runtime-scenario')
    scenario.project = dataset.project
    session.add(scenario)
    realization = Realization(name='test-basin-runtime-realization')
    realization.scenario = scenario
    input_file = tRIBSInput()
    input_file.run_parameters.time_variables.RUNTIME = runtime
    realization.input_file = input_file
    session.add(realization)
    session.commit()
    dataset.add_link(realization)
    session.commit()
    return scenario, realization


@pytest.mark.asyncio
async def test_dataset_receive_mrf_timeseries_ends_at_the_runtime_of_its_realization(
    a_session, a_mrf_dataset_with_files, make_communicator
):
    """The run length comes from the realization's RUNTIME, as on the map: the file name cannot tell the hours from a
    base name that ends in a digit, and a run of 10,000 hours or more has five digits of hours."""
    dataset = a_mrf_dataset_with_files
    project = await a_session.run_sync(_get_project, dataset)
    scenario, realization = await a_session.run_sync(_link_realization_with_runtime, dataset, 600)
    try:
        async with make_communicator(project.id) as communicator:
            # salas0700_00.mrf: the name says 700 hours
            payload = await _request_output_timeseries(communicator, dataset, 'MAP')
        assert len(payload['x']) == 600 and payload['x'][-1] == 600.0
    finally:
        await a_session.delete(realization)
        await a_session.delete(scenario)
        await a_session.commit()


@pytest.mark.parametrize(
    'dataset_type, hint', [
        (
            Dataset.DatasetTypes.RASTER_CONT_ASCII,
            'Check that each file is an ESRI ASCII grid and that the spatial reference is correct.'
        ),
        (
            Dataset.DatasetTypes.RASTER_DISC_GEOTIFF_TIMESERIES,
            'Check that each file is a GeoTIFF and that the spatial reference is correct.'
        ),
        (
            Dataset.DatasetTypes.FEATURES_SHAPEFILE,
            'Check that the zip contains the shapefile\'s .shp, .shx, .dbf and .prj files.'
        ),
        (Dataset.DatasetTypes.FEATURES_GEOJSON, 'Check that the file is valid GeoJSON.'),
        (
            Dataset.DatasetTypes.TRIBS_TIN,
            'Check that the mesh files (nodes, edges, triangles, elevations and Voronoi cells) are complete and '
            'belong to the same mesh.'
        ),
        (
            Dataset.DatasetTypes.TRIBS_OUT_TIME_DYNAMIC,
            'Check that the output files are complete and were written by this model\'s run.'
        ),
        (Dataset.DatasetTypes.TRIBS_NODE_LIST, 'Check that the files are complete and match the dataset type chosen.'),
        (None, 'Check that the files are complete and match the dataset type chosen.'),
        ('NOT_A_TYPE', 'Check that the files are complete and match the dataset type chosen.'),
    ]
)
def test_visualization_hint(dataset_type, hint):
    assert visualization_hint(dataset_type) == hint


@pytest.mark.asyncio
async def test_dataset_receive_basin_timeseries_of_another_layer(
    a_session, a_pixel_dataset_with_files, make_communicator
):
    dataset = a_pixel_dataset_with_files
    project = await a_session.run_sync(_get_project, dataset)
    async with make_communicator(project.id) as communicator:
        await communicator.send_json_to(
            {
                "action": {
                    "id": str(uuid.uuid4()),
                    "type": BackendActions.DATASET_GET_MRF_OR_RFT_TIMESERIES
                },
                "payload": {
                    "id": str(dataset.id),
                    "variable": "MAP_mm"
                },
            }
        )
        response = await communicator.receive_json_from()
        assert response["action"]["type"] == BackendActions.MESSAGE_ERROR
        assert response["payload"]["message"] == 'Only basin averaged layers have basin averaged time series.'


def test_read_point_series_unreadable_file(tmp_path, mocker):
    """The adapter's reason a file can't be read is plain and names only the file: the user gets it."""
    (tmp_path / 'basin_Outlet.qout').write_text('')
    mocker.patch(
        'tethysapp.tribs.consumers.handlers.dataset_backend_handler.read_node_file',
        side_effect=ValueError('Line 12 of basin_Outlet.qout holds a value that is not a number.')
    )
    with pytest.raises(UserError) as exc:
        _read_point_series(str(tmp_path), Dataset.DatasetTypes.TRIBS_OUT_QOUT, 'ds', 'Outlet', 'Qstrm_m3s')
    assert str(exc.value) == \
        "This layer's file could not be read: Line 12 of basin_Outlet.qout holds a value that is not a number."


def test_read_point_series_reads_a_node_next_to_a_file_it_cannot_read(tmp_path):
    """One bad file must not cost the other nodes their plot: it is left out of the map layer too."""
    (tmp_path / 'basin7.pixel').write_text('NodeID Time_hr Nwt_mm\n7 1.0 375.2\n7 2.0 376.2\n')
    (tmp_path / 'basin8.pixel').write_text('not a header\n')

    times, values = _read_point_series(str(tmp_path), Dataset.DatasetTypes.TRIBS_OUT_PIXEL, 'ds', '7', 'Nwt_mm')

    assert list(times) == [1.0, 2.0] and list(values) == [375.2, 376.2]


def test_read_basin_series_unreadable_file(tmp_path, mocker):
    (tmp_path / 'basin0600_00.mrf').write_text('')
    mocker.patch(
        'tethysapp.tribs.consumers.handlers.dataset_backend_handler.read_basin_series',
        side_effect=ValueError('basin0600_00.mrf has no rows within its run of 600 hours.')
    )
    with pytest.raises(UserError) as exc:
        _read_basin_series(str(tmp_path), Dataset.DatasetTypes.TRIBS_OUT_MRF, 'ds', 'MAP_mm', run_hours=600)
    assert str(exc.value) == \
        "This layer's file could not be read: basin0600_00.mrf has no rows within its run of 600 hours."


@pytest.mark.parametrize(
    'scenario_names, realization_names, text', [
        (['A'], [], 'scenario "A"'),
        ([], ['R'], 'realization "R"'),
        (['A', 'B'], ['R'], 'scenarios "A" and "B" and realization "R"'),
        (['A'], ['R', 'S', 'T'], 'scenario "A" and realizations "R", "S" and "T"'),
    ]
)
def test_linked_to_text(scenario_names, realization_names, text):
    assert linked_to_text(scenario_names, realization_names) == text


@pytest.mark.asyncio
@pytest.mark.parametrize(
    'make_action_id', [
        lambda outside: '../../outside',
        lambda outside: str(outside),
        lambda outside: str(uuid.uuid4()).upper(),
    ],
    ids=['relative-path', 'absolute-path', 'non-canonical-uuid']
)
async def test_dataset_receive_create_refuses_action_id_that_is_not_a_uuid(
    a_session, a_empty_project, make_communicator, tribsutils, mock_get_uploads_dir, tmp_path, test_files,
    make_action_id, caplog
):
    """A client that sends such an id is broken or tampered with: it gets the general message, the log the reason."""
    project = a_empty_project
    dataset_file = test_files / 'backend' / 'datasets' / 'ascii_raster' / 'p0531200418.txt'
    await mock_get_uploads_dir(project.id, uuid.uuid4(), (dataset_file, ))
    outside = tmp_path / 'outside'
    outside.mkdir()
    (outside / 'keep.txt').write_text('not an upload')
    action_id = make_action_id(outside)

    async with make_communicator(project.id) as communicator:
        await communicator.send_json_to(
            {
                "action": {
                    "id": action_id,
                    "type": BackendActions.DATASET_CREATE
                },
                "payload": {
                    "name": "Escape",
                    "dataset_type": Dataset.DatasetTypes.RASTER_CONT_ASCII,
                    "srid": "32613"
                },
            }
        )
        response = await communicator.receive_json_from()

    assert response["action"]["type"] == BackendActions.MESSAGE_ERROR
    assert response["payload"]["message"] == UNEXPECTED_ERROR_MESSAGE
    logged = [str(record.exc_info[1]) for record in caplog.records if record.exc_info]
    assert f'Invalid action id: {action_id}' in logged, logged
    assert (outside / 'keep.txt').exists()
    assert await tribsutils.a_get_datasets(a_session, project) == []


def _record_threads(mocker, *method_names):
    """Wrap the given Dataset methods so each call notes the thread it ran on, then runs the real method."""
    calls = []
    for method_name in method_names:
        original = getattr(Dataset, method_name)

        def _recording(*args, _name=method_name, _original=original, **kwargs):
            calls.append((_name, threading.get_ident()))
            return _original(*args, **kwargs)

        mocker.patch.object(Dataset, method_name, side_effect=_recording, autospec=True)
    return calls


async def _send_and_receive(communicator, action_type, payload, responses, action_id=None):
    action_id = action_id or str(uuid.uuid4())
    await communicator.send_json_to({"action": {"id": action_id, "type": action_type}, "payload": payload})
    return [await communicator.receive_json_from() for _ in range(responses)]


@pytest.mark.asyncio
async def test_dataset_receive_create_runs_slow_work_off_the_event_loop(
    a_session, a_empty_project, make_communicator, tribsutils, mock_get_spatial_manager, mock_get_uploads_dir, mocker,
    test_files
):
    project = a_empty_project
    action_id = str(uuid.uuid4())
    dataset_files = (test_files / 'backend' / 'datasets' / 'ascii_raster' / 'p0531200418.txt', )
    await mock_get_uploads_dir(project.id, action_id, dataset_files)
    calls = _record_threads(mocker, 'new', 'generate_visualization')

    async with make_communicator(project.id) as communicator:
        payload = {"name": "Off the loop", "dataset_type": Dataset.DatasetTypes.RASTER_CONT_ASCII, "srid": "32613"}
        responses = await _send_and_receive(
            communicator, BackendActions.DATASET_CREATE, payload, responses=3, action_id=action_id
        )

    assert responses[-1]["action"]["type"] == BackendActions.DATASET_DATA
    assert [name for name, _ in calls] == ['new', 'generate_visualization']
    assert all(thread != threading.get_ident() for _, thread in calls)
    assert len(await tribsutils.a_get_datasets(a_session, project)) == 1


@pytest.mark.asyncio
async def test_dataset_receive_duplicate_runs_slow_work_off_the_event_loop(
    a_session, a_dataset_with_files, make_communicator, mock_get_spatial_manager, mocker
):
    dataset = a_dataset_with_files
    project = await a_session.run_sync(_get_project, dataset)
    calls = _record_threads(mocker, 'duplicate', 'generate_visualization')

    async with make_communicator(project.id) as communicator:
        responses = await _send_and_receive(
            communicator, BackendActions.DATASET_DUPLICATE, {"id": str(dataset.id)}, responses=3
        )

    assert responses[-1]["action"]["type"] == BackendActions.DATASET_DATA
    assert responses[-1]["payload"]["name"] == f"{dataset.name} (1)"
    assert [name for name, _ in calls] == ['duplicate', 'generate_visualization']
    assert all(thread != threading.get_ident() for _, thread in calls)


@pytest.mark.asyncio
async def test_dataset_receive_create_new_dataset_fails_in_worker(
    a_session, a_empty_project, make_communicator, tribsutils, mock_get_spatial_manager, mock_get_uploads_dir, mocker,
    test_files, caplog
):
    """An error in the worker still reaches the browser: as the general message, with the reason in the log."""
    project = a_empty_project
    action_id = str(uuid.uuid4())
    dataset_files = (test_files / 'backend' / 'datasets' / 'ascii_raster' / 'p0531200418.txt', )
    await mock_get_uploads_dir(project.id, action_id, dataset_files)
    mocker.patch.object(Dataset, 'init', side_effect=ValueError('Could not read the dataset files.'))

    async with make_communicator(project.id) as communicator:
        payload = {"name": "Broken", "dataset_type": Dataset.DatasetTypes.RASTER_CONT_ASCII, "srid": "32613"}
        responses = await _send_and_receive(
            communicator, BackendActions.DATASET_CREATE, payload, responses=1, action_id=action_id
        )

    assert responses[0]["action"]["type"] == BackendActions.MESSAGE_ERROR
    assert responses[0]["payload"]["message"] == UNEXPECTED_ERROR_MESSAGE
    logged = [str(record.exc_info[1]) for record in caplog.records if record.exc_info]
    assert 'Could not read the dataset files.' in logged, logged
    assert await tribsutils.a_get_datasets(a_session, project) == []


@pytest.mark.asyncio
async def test_dataset_receive_create_generates_one_visualization_at_a_time(
    a_session, a_empty_project, make_communicator, mock_get_spatial_manager, mock_get_uploads_dir, mocker, test_files
):
    project = a_empty_project
    action_id = str(uuid.uuid4())
    dataset_files = (test_files / 'backend' / 'datasets' / 'ascii_raster' / 'p0531200418.txt', )
    await mock_get_uploads_dir(project.id, action_id, dataset_files)
    locks_held = []
    queue, lock = dataset_backend_handler._VISUALIZATION_QUEUE, dataset_backend_handler._VISUALIZATION_LOCK
    mocker.patch.object(
        Dataset,
        'generate_visualization',
        autospec=True,
        side_effect=lambda *args, **kwargs: locks_held.append((queue.locked(), lock.locked()))
    )

    async with make_communicator(project.id) as communicator:
        payload = {"name": "Locked", "dataset_type": Dataset.DatasetTypes.RASTER_CONT_ASCII, "srid": "32613"}
        responses = await _send_and_receive(
            communicator, BackendActions.DATASET_CREATE, payload, responses=3, action_id=action_id
        )

    assert responses[-1]["action"]["type"] == BackendActions.DATASET_DATA
    assert locks_held == [(True, True)]
    assert not queue.locked()
    assert not lock.locked()
