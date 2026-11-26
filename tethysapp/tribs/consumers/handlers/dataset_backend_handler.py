import logging
import math
import os
import re
import aioshutil
from pathlib import Path

from tribs_adapter.resources import Dataset
from tribs_adapter.common.node_timeseries import BASIN_TIME_COLUMN, NODE_TIME_COLUMN, pixel_files_by_node, \
    qout_files_by_point, read_basin_file, read_node_file
from tribs_adapter.common.output_variables import describe as describe_variable, kind_for_dataset_type, \
    split_unit_suffix
from tribs_adapter.resources.dataset import DatasetTypes
from ..backend_actions import BackendActions
from ..exc import LinkedDatasetError
from .resource_backend_handler import ResourceBackendHandler as RBH

log = logging.getLogger(__name__)


def _plot_values(series):
    """The values of a series for a plot: a list with None where the file has no number (nan, inf), which JSON cannot
    carry."""
    return [float(value) if math.isfinite(value) else None for value in series]


# The run length in the name of a basin averaged file: salas0240_00.mrf is the file of a 240 hour run
_BASIN_FILE_RUN_LENGTH = re.compile(r'(?P<hours>\d{4})_(?P<minutes>\d{2})\.mrf$')


def _run_hours(basin_file):
    """The length of the run in hours, from the name of its basin averaged file; None when the name does not say."""
    match = _BASIN_FILE_RUN_LENGTH.search(os.path.basename(str(basin_file)))
    if match is None:
        return None
    return int(match.group('hours')) + int(match.group('minutes')) / 60


def _within_run(frame, time_column, run_hours):
    """The rows of a basin file up to the end of the run.

    tRIBS writes a few more rows after the run's last hour (salas0240_00.mrf has rows for hours 241 to 244) in which
    most variables are zero, some hold a filler value and the rest fade out: a plot shows every variable dropping at
    the end. Without a run length the rows are returned as they are.
    """
    if run_hours is None:
        return frame
    return frame[frame[time_column] <= run_hours]


def _without_zero_tail(frame, time_column):
    """The rows of a basin file without the last ones in which every variable is zero.

    tRIBS can end the basin averaged file with a few rows of zeros (a model engine error at the end of a run), which
    a plot shows as every variable dropping to zero. Rows of zeros before the last row with a value are kept, and so
    is a file with nothing but zeros.
    """
    values = frame.drop(columns=[time_column])
    has_value = (values != 0).any(axis=1).to_numpy()
    if not has_value.any():
        return frame
    return frame.iloc[:len(has_value) - has_value[::-1].argmax()]


class DatasetBackendHandler(RBH):
    SEND_DATA_ACTION: BackendActions = BackendActions.DATASET_DATA
    UPDATABLE_PROPS: list[str] = ['name', 'description', 'attributes', 'public', 'status', 'dataset_type']
    READONLY_ATTRS = ['files', 'input_file', 'dataset_type', 'viz']

    @property
    def receiving_actions(self) -> dict[BackendActions, callable]:
        return {
            BackendActions.DATASET_CREATE: self.receive_create,
            BackendActions.DATASET_DATA: self.receive_data,
            BackendActions.DATASET_DELETE: self.receive_delete,
            BackendActions.DATASET_DUPLICATE: self.receive_duplicate,
            BackendActions.DATASET_GET_PIXEL_TIMESERIES: self.receive_czml_point_timeseries,
            BackendActions.DATASET_GET_MRF_OR_RFT_TIMESERIES: self.receive_mrf_or_rft_timeseries,
            BackendActions.DATASET_UPDATE: self.receive_update,
        }

    @RBH.action_handler
    async def receive_create(self, event, action, data, session):
        """Handle received create dataset messages."""
        project = await self.get_project(session)
        action_id = action.get('id')
        app_user = await self.get_app_user(session)

        # Locate files
        uploads_dir = await self.get_uploads_dir()
        action_uploads_dir = uploads_dir / action_id
        assert await action_uploads_dir.exists(
        ), f'Uploads directory for DATASET_CREATE action "{action_id}" does not exist.'
        items = [Path(f) async for f in action_uploads_dir.glob('*')]
        log.debug(f'Found {len(items)} files in action uploads directory: "{action_uploads_dir}"')

        def _new_dataset(session, app_user, name, description, project, dataset_type, srid, items, relative_to):
            created_by = app_user.username if app_user else 'unknown'
            organizations = app_user.organizations if app_user else []
            return Dataset.new(
                session=session,
                name=name,
                description=description,
                created_by=created_by,
                project=project,
                dataset_type=dataset_type,
                srid=srid,
                items=items,
                relative_to=relative_to,
                organizations=organizations,
            )

        new_dataset = await session.run_sync(
            _new_dataset,
            app_user=app_user,
            name=await self.make_unique(data.get('name'), Dataset, project),
            description=data.get('description'),
            project=project,
            dataset_type=Dataset.DatasetTypes(data.get('dataset_type', 'UNKNOWN')),
            srid=data.get('srid'),
            items=items,
            relative_to=action_uploads_dir,
        )

        # Clean-up action uploads directory
        log.debug(f'Cleaning up action uploads directory: "{action_uploads_dir}"')
        await aioshutil.rmtree(action_uploads_dir, ignore_errors=True)

        # Create viz
        await self._generate_visualization(session, action, new_dataset)

        log.debug(f'Created new dataset named: "{new_dataset.name}"')
        await self.send_data(session, new_dataset, action.get('id'))

    @RBH.action_handler
    async def receive_data(self, event, action, data, session):
        """Handle received get dataset messages."""
        dataset_id = data.get('id')
        dataset = await self.get_dataset(session, dataset_id)
        await self.send_data(session, dataset, action.get('id'))

    @RBH.action_handler
    async def receive_delete(self, event, action, data, session):
        """Handle received delete dataset messages."""
        dataset_id = data.get('id')
        log.debug(f'Deleting dataset with ID: "{dataset_id}"')
        dataset = await self.get_dataset(session, dataset_id)

        def _check_for_links(_, dataset):
            if dataset.linked_scenarios or dataset.linked_realizations:
                raise LinkedDatasetError(
                    f'Dataset "{dataset.name}" cannot be deleted because it is linked to one or more scenarios or realizations.',  # noqa: E501
                    dataset
                )

        await session.run_sync(_check_for_links, dataset)
        await self.set_status(session, dataset, dataset.STATUS_DELETING)
        await self.send_processing_progress(
            session=session,
            for_action=action,
            dataset=dataset,
            status=dataset.STATUS_PROCESSING,
            message=f'Deleting dataset "{dataset.name}", please wait.',
        )
        await self._delete_dataset(session, dataset)
        await self.send_processing_progress(
            session=session,
            for_action=action,
            dataset=dataset,
            status=dataset.STATUS_COMPLETE,
            message=f'Deleted dataset "{dataset.name}".',
        )
        log.debug(f'Deleted dataset with ID: "{dataset_id}"')
        await self.send_action(BackendActions.DATASET_DELETE, {"id": str(dataset_id)})

    @RBH.action_handler
    async def receive_duplicate(self, event, action, data, session):
        """Handle received duplicate dataset messages."""
        dataset_id = data.get('id')
        log.debug(f'Duplicating dataset with ID: "{dataset_id}"')
        project = await self.get_project(session)
        og_dataset = await self.get_dataset(session, dataset_id)
        user = self.backend_consumer.scope.get('user')
        name = await self.make_unique(og_dataset.name, Dataset, project)

        def _duplicate_dataset(_, og_dataset, user, name):
            return Dataset.duplicate(
                dataset=og_dataset,
                created_by=user.username if user else 'unknown',
                name=name,
            )

        dup_dataset = await session.run_sync(_duplicate_dataset, og_dataset, user, name)

        # Generate visualization
        await self._generate_visualization(session, action, dup_dataset)
        await self.send_data(session, dup_dataset, action.get('id'))

    @staticmethod
    def _describe_timeseries_variable(dataset, variable, file_units=None):
        """How to present a time series variable: ``{'label', 'units', 'tier', 'description', 'factor'}`` from the
        output variable table, or the raw name with the units of the file header for variables it does not cover.

        Args:
            dataset (Dataset): Dataset the variable belongs to (its type selects the variable table).
            variable (str): Layer name as the frontend knows it (``'Nwt_mm'``, ``'Qstrm_m3-s'`` or ``'MAP'``).
            file_units (str): Units of the variable from the mrf/rft units row, if any.
        """
        kind = kind_for_dataset_type(dataset.dataset_type)
        if dataset.dataset_type in (Dataset.DatasetTypes.TRIBS_OUT_PIXEL, Dataset.DatasetTypes.TRIBS_OUT_QOUT):
            base, unit_token = split_unit_suffix(variable)
            return describe_variable(kind, base, unit_token=unit_token)
        return describe_variable(kind, variable, file_units=file_units)

    @RBH.action_handler
    async def receive_czml_point_timeseries(self, event, action, data, session):
        """Handle received get timeseries messages."""
        dataset_id = data.get('id')
        point_id = data.get('point_id')
        variable = data.get('variable')
        dataset = await self.get_dataset(session, dataset_id)

        if dataset.dataset_type not in [Dataset.DatasetTypes.TRIBS_OUT_PIXEL, Dataset.DatasetTypes.TRIBS_OUT_QOUT]:
            raise ValueError(f'Dataset with ID: "{dataset_id}" is not a TRIBS_OUT_PIXEL dataset.')

        def _get_czml_point_file_dataset(session, dataset, point_id, variable):
            # The file of the point: a pixel file by the node ID it holds, a qout file by its name
            collection_path = dataset.file_collection_client.path
            files = os.listdir(collection_path)
            if dataset.dataset_type == Dataset.DatasetTypes.TRIBS_OUT_PIXEL:
                point_files = [os.path.join(collection_path, f) for f in files if f.endswith('.pixel')]
                files_by_point = {str(node): path for node, path in pixel_files_by_node(point_files).items()}
            else:
                point_files = [os.path.join(collection_path, f) for f in files if f.endswith('.qout')]
                files_by_point = qout_files_by_point(point_files)
            selected_point_file = files_by_point.get(str(point_id))
            if not selected_point_file:
                raise ValueError(f'Point file for point ID: "{point_id}" not found in dataset with ID: "{dataset_id}".')

            df = read_node_file(selected_point_file)
            if variable not in df.columns:
                raise ValueError(
                    f'Variable "{variable}" not found in {os.path.basename(selected_point_file)} of dataset with '
                    f'ID: "{dataset_id}".'
                )
            return df[NODE_TIME_COLUMN], df[variable]

        time, variable_data = await session.run_sync(_get_czml_point_file_dataset, dataset, point_id, variable)
        info = self._describe_timeseries_variable(dataset, variable)

        # The series for a plot, with values in display units and how to label it. What was asked for (dataset, point
        # and variable) is sent back so the frontend can tell which request a reply answers.
        await self.send_action(
            BackendActions.DATASET_GET_PIXEL_TIMESERIES, {
                'x': _plot_values(time),
                'y': _plot_values(variable_data * info['factor']),
                'dataset_id': str(dataset.id),
                'point_id': point_id,
                'name': variable,
                'label': info['label'],
                'units': info['units'],
            }
        )

    @RBH.action_handler
    async def receive_mrf_or_rft_timeseries(self, event, action, data, session):
        """Handle received get mrf/rft timeseries messages."""
        dataset_id = data.get('id')
        variable = data.get('variable')
        dataset = await self.get_dataset(session, dataset_id)

        if dataset.dataset_type not in [DatasetTypes.TRIBS_OUT_MRF, DatasetTypes.TRIBS_OUT_RFT]:
            raise ValueError(
                f'Dataset with ID: "{dataset_id}-{dataset.dataset_type}" '
                'is not a TRIBS_OUT_MRF or TRIBS_OUT_RFT dataset.'
            )

        def _get_mrf_or_rft_dataset(session, dataset, variable):
            # Get pixel file from dataset file collection
            files = os.listdir(dataset.file_collection_client.path)

            extension = None
            if dataset.dataset_type == Dataset.DatasetTypes.TRIBS_OUT_MRF:
                extension = '.mrf'
            elif dataset.dataset_type == Dataset.DatasetTypes.TRIBS_OUT_RFT:
                extension = '.rft'

            # The first file by name, as the map layer uses
            out_files = sorted(
                os.path.join(dataset.file_collection_client.path, f) for f in files if f.endswith(extension)
            )
            selected_out_file = out_files[0] if out_files else None

            if not selected_out_file:
                raise ValueError(f'Output file not found in dataset with ID: "{dataset_id}".')

            df, units = read_basin_file(selected_out_file)
            if dataset.dataset_type == Dataset.DatasetTypes.TRIBS_OUT_MRF:
                df = _within_run(df, BASIN_TIME_COLUMN, _run_hours(selected_out_file))
                df = _without_zero_tail(df, BASIN_TIME_COLUMN)
            if variable not in df.columns:
                raise ValueError(
                    f'Variable "{variable}" not found in {os.path.basename(selected_out_file)} of dataset with '
                    f'ID: "{dataset_id}".'
                )
            return df[BASIN_TIME_COLUMN], df[variable], units.get(variable)

        time, variable_data, file_units = await session.run_sync(_get_mrf_or_rft_dataset, dataset, variable)
        info = self._describe_timeseries_variable(dataset, variable, file_units=file_units)

        # The series for a plot, with values in display units and how to label it. What was asked for (dataset and
        # variable) is sent back so the frontend can tell which request a reply answers.
        await self.send_action(
            BackendActions.DATASET_GET_MRF_OR_RFT_TIMESERIES, {
                'x': _plot_values(time),
                'y': _plot_values(variable_data * info['factor']),
                'dataset_id': str(dataset.id),
                'name': variable,
                'label': info['label'],
                'units': info['units'],
            }
        )

    @RBH.action_handler
    async def receive_update(self, event, action, data, session):
        """Handle received update dataset messages."""
        dataset_id = data.get('id')
        dataset = await self.get_dataset(session, dataset_id)
        log.debug(f'Updating dataset with ID: "{dataset.id}" with "{data}"')

        def _update_dataset(session, dataset, data):
            for prop, val in data.items():
                if prop not in self.UPDATABLE_PROPS:
                    continue
                if prop == 'attributes':
                    for attr, aval in val.items():
                        if attr in self.READONLY_ATTRS:
                            continue
                        dataset.set_attribute(attr, aval)
                elif prop == 'status':
                    if val not in dataset.valid_statuses():
                        log.warning(f'Invalid status "{val}" for Dataset with ID: "{dataset_id}", skipping...')
                        continue
                    dataset.set_status(status=val)
                else:
                    # Only set properties that exist on the dataset
                    if getattr(dataset, prop, self.PROP_DNE) != self.PROP_DNE:  # None is valid
                        log.debug(f'Setting property "{prop}" to "{val}"')
                        setattr(dataset, prop, val)
            session.commit()

        await session.run_sync(_update_dataset, dataset, data)

        log.debug(f'Successfully updated dataset with ID: "{dataset_id}"')
        await self.send_data(session, dataset, action.get('id'))

    async def send_processing_progress(self, session, for_action, dataset, status, message, details=None):
        """Send a processing progress message for the given dataset.

        Args:
            session (Session): SQLAlchemy session.
            for_action (dict): Action that processing progress update is for.
            dataset (Dataset): Dataset that is being processed.
            status (str): One of 'processing', 'success', 'error', or 'warning'.
            message (str): A user-friendly message to be displayed to the user.
            details (dict|str): Additional details about the processing progress.
        """
        # Send the progress update
        for_action_id = for_action.get('id')
        await self.send_action(
            BackendActions.DATASET_PROCESSING_PROGRESS, {
                'id': str(dataset.id),
                'progress':
                    {
                        'forActionId': str(for_action_id),
                        'status': status,
                        'message': message,
                        'details': details,
                    },
            }
        )

    async def _generate_visualization(self, session, action, dataset):
        """Generate visualization artifacts for the given dataset.

        Args:
            session (Session): SQLAlchemy session.
            action (dict): Action that triggered the visualization generation.
            dataset (Dataset): Dataset to generate visualization for.

        Raises:
            Exception: will delete the given dataset if an exception occurs and then raise it.
        """
        await self.set_status(session, dataset, dataset.STATUS_PROCESSING)
        await self.send_processing_progress(
            session=session,
            for_action=action,
            dataset=dataset,
            status=dataset.STATUS_PROCESSING,
            message=f'Generating visualization for "{dataset.name}", please wait.',
        )
        try:
            spatial_manager = await self.get_spatial_manager()
            await session.run_sync(dataset.generate_visualization, spatial_manager)
            await self.set_status(session, dataset, dataset.STATUS_COMPLETE)
            await self.send_processing_progress(
                session=session,
                for_action=action,
                dataset=dataset,
                status=dataset.STATUS_COMPLETE,
                message=f'Finished generating visualization for "{dataset.name}".',
            )
        except Exception as e:
            # Remove dataset and file collection if viz creation fails
            await self.set_status(session, dataset, dataset.STATUS_ERROR)
            await self.send_processing_progress(
                session=session,
                for_action=action,
                dataset=dataset,
                status=dataset.STATUS_ERROR,
                message=f'Failed to generate visualization for "{dataset.name}".',
                details=str(e),
            )
            await self._delete_dataset(session, dataset)
            raise e

    async def _remove_visualization(self, session, dataset):
        # Clean up viz
        try:
            spatial_manager = await self.get_spatial_manager()
            await session.run_sync(dataset.remove_visualization, spatial_manager)
        except Exception as e:
            log.exception(f'Failed to remove visualization for dataset with ID: "{dataset.id}". {e}')

    async def _delete_dataset(self, session, dataset, delete_viz=True):
        """Delete the given dataset."""
        # Clean up viz
        if delete_viz:
            await self._remove_visualization(session, dataset)

        # Clean up file collection
        try:

            def _delete_file_collection(_):
                dataset.file_collection_client.delete()

            await session.run_sync(_delete_file_collection)
        except AttributeError as e:
            if "'NoneType' object has no attribute 'id'" in str(e):
                log.warning(f"File collection for dataset with ID: '{dataset.id}' was already deleted. Skipping...")
            else:
                raise e

        await session.delete(dataset)
        await session.commit()
