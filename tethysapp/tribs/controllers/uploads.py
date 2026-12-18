"""HTTP endpoints for uploading files to a project, in place of streaming them over the project editor's websocket.

The client sends each file in pieces to ``upload/chunk``, then calls ``upload/complete`` once every piece has been
accepted. After that it sends the action that uses the files (such as DATASET_CREATE) over the websocket, with the
same action id, and the action finds the files in the action's upload directory.

Before that, ``upload/resolve-srs`` names the EPSG code of a ``.prj`` file the user chose, so the upload dialog can
pre-select its spatial reference.

Only JWT bearer tokens are accepted, the same token the websocket authenticates with. Token requests need no CSRF
token.

Each endpoint is an async view that runs its DRF view in a worker thread. Under ASGI Django runs a sync view on the one
thread per process that it shares with ``database_sync_to_async`` calls, including the project editor websocket's.
Joining and unzipping a large upload there would hold up every websocket action in the process until it finished.
"""
import logging

from channels.db import database_sync_to_async

from rest_framework import status
from rest_framework.decorators import api_view, authentication_classes, parser_classes, permission_classes
from rest_framework.parsers import JSONParser, MultiPartParser
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework_simplejwt.authentication import JWTAuthentication
from tethys_sdk.routing import controller

from tethysapp.tribs import uploads
from tethysapp.tribs.spatial_reference import MAX_WKT_CHARS, resolve_wkt_to_srid
from tethysapp.tribs.app import Tribs as app
from tethysapp.tribs.project_access import user_can_access_project

log = logging.getLogger(__name__)


def _not_an_object(request):
    """A Response refusing a body that is not a JSON object or form fields, or None."""
    if isinstance(request.data, dict):
        return None
    # A JSON body can be any JSON value; the fields the endpoints read are only in an object.
    return Response({'error': 'Expected a JSON object or form fields.'}, status=status.HTTP_400_BAD_REQUEST)


def _project_access_refusal(request, resource_id):
    """A Response refusing a user who cannot open the project, or None."""
    session_maker = app.get_persistent_store_database(app.DATABASE_NAME, as_sessionmaker=True)
    if not user_can_access_project(session_maker, request.user, resource_id, request.path):
        return Response({'error': 'You do not have access to this project.'}, status=status.HTTP_403_FORBIDDEN)
    return None


def _project_upload_dir(request, resource_id):
    """Return the action's upload directory, or a Response refusing the request."""
    refusal = _not_an_object(request)
    if refusal:
        return None, refusal
    action_id = request.data.get('forActionId')
    try:
        upload_dir = uploads.get_uploads_dir(app.get_app_workspace().path, resource_id, action_id)
    except ValueError as e:
        return None, Response({'error': str(e)}, status=status.HTTP_400_BAD_REQUEST)

    refusal = _project_access_refusal(request, resource_id)
    if refusal:
        return None, refusal
    return upload_dir, None


def _off_shared_thread(drf_view):
    """Make an async view that runs ``drf_view`` in a worker thread rather than Django's shared sync thread.

    csrf_exempt: the CSRF middleware checks this outer view, not the DRF view inside it. Only bearer tokens are
    accepted, never session cookies, so there is no cross-site request to forge.
    """
    run = database_sync_to_async(drf_view, thread_sensitive=False)

    async def view(request, resource_id):
        return await run(request, resource_id=resource_id)

    # Set the attribute rather than use @csrf_exempt: in Django 4.2 that decorator wraps the view in a sync function,
    # and Django would then call this coroutine function as if it were sync.
    view.csrf_exempt = True
    return view


@api_view(['POST'])
@authentication_classes([JWTAuthentication])
@permission_classes([IsAuthenticated])
@parser_classes([MultiPartParser])
def _upload_chunk(request, resource_id):
    """Accept one piece of one file.

    Multipart fields: ``forActionId`` (UUID of the action the files are for), ``fileName``, ``currChunk`` (from 1),
    ``numChunks`` and the piece itself as the file field ``chunk``.
    """
    upload_dir, refusal = _project_upload_dir(request, resource_id)
    if refusal:
        return refusal

    chunk = request.FILES.get('chunk')
    if chunk is None:
        return Response({'error': 'Missing file field "chunk".'}, status=status.HTTP_400_BAD_REQUEST)
    if chunk.size > uploads.MAX_CHUNK_BYTES:
        return Response(
            {'error': f'Piece is larger than {uploads.MAX_CHUNK_BYTES} bytes.'},
            status=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
        )

    try:
        uploads.write_chunk(
            upload_dir,
            request.data.get('fileName'),
            request.data.get('currChunk'),
            request.data.get('numChunks'),
            chunk,
        )
    except ValueError as e:
        return Response({'error': str(e)}, status=status.HTTP_400_BAD_REQUEST)
    return Response({'received': True})


@api_view(['POST'])
@authentication_classes([JWTAuthentication])
@permission_classes([IsAuthenticated])
@parser_classes([JSONParser])
def _upload_complete(request, resource_id):
    """Assemble the uploaded files once every piece has arrived.

    JSON body: ``{"forActionId": <UUID>, "files": [{"name": <file name>, "numChunks": <int>}, ...]}``. Zip files are
    unpacked and subdirectories flattened. Returns ``{"fileNames": [...]}``, the files now ready for the action.
    """
    upload_dir, refusal = _project_upload_dir(request, resource_id)
    if refusal:
        return refusal

    try:
        file_names = uploads.complete_upload(upload_dir, request.data.get('files'))
    except ValueError as e:
        return Response({'error': str(e)}, status=status.HTTP_400_BAD_REQUEST)
    return Response({'fileNames': file_names})


@api_view(['POST'])
@authentication_classes([JWTAuthentication])
@permission_classes([IsAuthenticated])
@parser_classes([JSONParser])
def _resolve_srs(request, resource_id):
    """Name the EPSG code of a spatial reference spelled out as WKT (the text of a .prj file).

    JSON body: ``{"wkt": <WKT>}``. Returns ``{"srid": <EPSG code>, "name": <its name>}``, both null when the WKT
    names no EPSG code (see ``resolve_wkt_to_srid``).
    """
    refusal = _not_an_object(request)
    if refusal:
        return refusal
    try:
        uploads.validate_uuid(resource_id, 'project id')
    except ValueError as e:
        return Response({'error': str(e)}, status=status.HTTP_400_BAD_REQUEST)
    wkt = request.data.get('wkt')
    if not isinstance(wkt, str) or not wkt.strip():
        return Response({'error': 'Expected the WKT as a string in "wkt".'}, status=status.HTTP_400_BAD_REQUEST)
    if len(wkt) > MAX_WKT_CHARS:
        return Response(
            {'error': f'The WKT is longer than {MAX_WKT_CHARS} characters.'}, status=status.HTTP_400_BAD_REQUEST
        )
    refusal = _project_access_refusal(request, resource_id)
    if refusal:
        return refusal

    srid, name = resolve_wkt_to_srid(wkt)
    return Response({'srid': srid, 'name': name})


# login_required=False: Tethys' login check is session based and would redirect a token request to the login page.
# The DRF views authenticate the token and refuse anonymous requests with 401 instead.
upload_chunk = controller(name='project_upload_chunk', url='project/{resource_id}/upload/chunk',
                          login_required=False)(_off_shared_thread(_upload_chunk))

upload_complete = controller(
    name='project_upload_complete', url='project/{resource_id}/upload/complete', login_required=False
)(_off_shared_thread(_upload_complete))

resolve_srs = controller(
    name='project_upload_resolve_srs', url='project/{resource_id}/upload/resolve-srs', login_required=False
)(_off_shared_thread(_resolve_srs))
