#!/opt/tethys-python
import inspect
import os
import sys
import tempfile
import traceback
import zipfile

from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from tethys_dataset_services.engines.geoserver_engine import GeoServerSpatialDatasetEngine
from tribs_adapter.common.job_args import loggable_args
from tribs_adapter.io.util import check_files_and_folders_for_filetype
from tribs_adapter.resources import Scenario, Realization, Project
from tribs_adapter.services.tribs_spatial_manager import TribsSpatialManager

# The attribute of a realization whose upload failed that says why (shown in the project tree)
UPLOAD_ERROR_ATTRIBUTE = 'upload_error'


def check_collected_output(realization, input_file, model_root):
    """Refuse an upload whose output was not found, or not all collected.

    ``Realization.init`` keeps the output it can and lists what went wrong in ``output_problems``: tRIBSpar output it
    could not put together, or the mesh tRIBS wrote with the output not kept. Without that mesh the output is drawn
    on the scenario mesh, whose node order may not be the output's, so the values can be on the wrong cells.

    Args:
        realization(Realization): The realization, after ``init``.
        input_file(str): Path of the tRIBS input file of the upload.
        model_root(str): The folder the paths of the input file are relative to.

    Raises:
        RuntimeError: When nothing was linked to the realization, or ``init`` listed a problem.
    """
    if not realization.linked_datasets:
        raise RuntimeError(
            'No output files were found at the locations named by the OUTFILENAME and OUTHYDROFILENAME cards '
            f'of "{os.path.basename(input_file)}" (relative to {model_root}). Nothing was linked to the '
            'realization.'
        )

    # An adapter from before output_problems has no such list
    problems = getattr(realization, 'output_problems', [])
    if problems:
        raise RuntimeError(
            f'The output of the run in "{os.path.basename(input_file)}" could not all be collected: ' +
            ' '.join(problems)
        )


def record_failure(session, realization, resource_id, status_key, error):
    """Mark the realization of a failed upload as failed, with the reason, so the project tree shows it as failed.

    The finalize job, which sets the realization's own status from the upload's, does not run after a failed job, so
    it is set here. The output already linked is kept. When the error left the session unusable (a failed flush), the
    session is rolled back and the realization read again, so the failure is still recorded.
    """
    def mark(failed):
        failed.set_status(status_key, Realization.STATUS_ERROR)
        failed.set_status(Realization.ROOT_STATUS_KEY, Realization.STATUS_FAILED)
        failed.set_attribute(UPLOAD_ERROR_ATTRIBUTE, str(error))

    mark(realization)
    try:
        session.commit()
    except Exception:
        session.rollback()
        mark(session.query(Realization).get(resource_id))
        session.commit()


def run(
    resource_db_url, project_id, scenario_id, resource_id, input_archive, srid, geoserver_endpoint,
    geoserver_public_endpoint, geoserver_username, geoserver_password, status_key
):
    """
    Condor executable that creates the geoserver layers for GSSHA projects.

    Args:
        resource_db_url(str): SQLAlchemy url to the Resource database (e.g.: postgresql://postgres:pass@localhost:5432/db).
        project_id(str): ID of associated project.
        scenario_id(str): ID of associated scenario.
        resource_id(str): ID of the Resource associated with the GSSHA model.
        input_archive(str): Path to the GSSHA model zip archive.
        srid(str): Spatial reference system id (e.g.: 4236).
        geoserver_endpoint(str): Url to the GeoServer public endpoint (e.g.: http://localhost:8181/geoserver/rest/).
        geoserver_public_endpoint(str): Url to the GeoServer public endpoint (e.g.: https://geoserver.aquaveo.com/geoserver/rest/).
        geoserver_username(str): Administrator username for given GeoServer.
        geoserver_password(str): Administrator password for given GeoServer.
        status_key(str): Name of status key to use for status updates on the Resource.
    """  # noqa: E501
    resource_db_session = None
    realization = None
    try:
        make_session = sessionmaker()
        gs_engine = GeoServerSpatialDatasetEngine(
            endpoint=geoserver_endpoint,
            username=geoserver_username,
            password=geoserver_password,
        )
        gs_engine.public_endpoint = geoserver_public_endpoint
        gs_manager = TribsSpatialManager(gs_engine)

        resource_db_engine = create_engine(resource_db_url)
        resource_db_session = make_session(bind=resource_db_engine)
        realization = resource_db_session.query(Realization).get(resource_id)
        project = resource_db_session.query(Project).get(project_id)
        scenario = resource_db_session.query(Scenario).get(scenario_id)

        if realization is None:
            raise RuntimeError(f'Could not find Resource of type "{Realization.TYPE}" with id "{resource_id}".')

        if project is None:
            raise RuntimeError(f'Could not find Project with id "{project_id}".')

        if scenario is None:
            raise RuntimeError(f'Could not find Scenario with id "{scenario_id}".')

        # Use a temporary directory to unzip our data and find the input file
        with tempfile.TemporaryDirectory() as temp_dir:
            with zipfile.PyZipFile(input_archive, 'r') as z:
                # Extracting all the members of the zip into a specific location.
                z.extractall(path=temp_dir)
                input_file = check_files_and_folders_for_filetype(temp_dir, '.in')

            if input_file is None:
                raise RuntimeError('Could not find tRIBS input file while initializing realization.')

            # The paths in the input file are relative to the directory that contains it, which is not the root of
            # the extracted archive when the archive has a top-level folder (e.g. "SALAS/salas.in").
            model_root = os.path.dirname(input_file)
            sys.stdout.write(f'Model root: {model_root}\n')

            # Initialize the realization and its output datasets, including viz
            realization.init(scenario=scenario, model_root=model_root, spatial_manager=gs_manager)
            check_collected_output(realization, input_file, model_root)

        realization.set_status(status_key, Realization.STATUS_SUCCESS)
        resource_db_session.commit()
        sys.stdout.write(f'\nSuccessfully processed {resource_id}\n')

    except Exception as e:
        traceback.print_exc(file=sys.stderr)
        sys.stderr.write(type(e).__name__)
        sys.stderr.write(repr(e))
        if realization:
            record_failure(resource_db_session, realization, resource_id, status_key, e)
        raise e
    finally:
        resource_db_session and resource_db_session.close()


# Where the GeoServer password is in the job's arguments: run(*args) binds them in the order of its parameters
PASSWORD_POSITION = list(inspect.signature(run).parameters).index('geoserver_password')

if __name__ == "__main__":
    args = sys.argv
    args.pop(0)
    sys.stdout.write(f'Args: {loggable_args(args, password_position=PASSWORD_POSITION)}\n')
    sys.stdout.write(f'GEOSERVER_CLUSTER_PORTS: {os.environ.get("GEOSERVER_CLUSTER_PORTS")}\n')
    run(*args)
