import asyncio
import json
import subprocess
import sys
import threading
import uuid

import pytest
import pytest_asyncio
from asgiref.sync import sync_to_async
from channels.db import database_sync_to_async
from django.core.files.uploadedfile import SimpleUploadedFile
from django.db import connections
from django.test import AsyncClient
from django.urls import re_path
from rest_framework.test import APIRequestFactory
from rest_framework_simplejwt.tokens import AccessToken

from tethysapp.tribs import uploads
from tethysapp.tribs.controllers.uploads import (
    _off_shared_thread, _resolve_srs, _upload_chunk, _upload_complete, resolve_srs, upload_chunk, upload_complete
)
from tethysapp.tribs.spatial_reference import MAX_WKT_CHARS

PROJECT_ID = str(uuid.uuid4())

# URLconf for test_routed_request_passes_csrf_and_completes, with the patterns Tethys registers for the two views.
# Neither the portal URLconf (it looks up the configured app in the portal database) nor app().registered_url_maps
# (it reloads every controller module, breaking other tests' imports and patches) can be used in the test process.
URL_PATTERNS = {
    'project_upload_chunk': r'^project/(?P<resource_id>[0-9A-Za-z-_.]+)/upload/chunk/$',
    'project_upload_complete': r'^project/(?P<resource_id>[0-9A-Za-z-_.]+)/upload/complete/$',
    'project_upload_resolve_srs': r'^project/(?P<resource_id>[0-9A-Za-z-_.]+)/upload/resolve-srs/$',
}
urlpatterns = [
    re_path(URL_PATTERNS['project_upload_chunk'], upload_chunk),
    re_path(URL_PATTERNS['project_upload_complete'], upload_complete),
    re_path(URL_PATTERNS['project_upload_resolve_srs'], resolve_srs),
]


@pytest.fixture
def user(db, django_user_model):
    return django_user_model.objects.create_user(username='uploader', password='password')


@pytest.fixture
def auth_header(user):
    return {'HTTP_AUTHORIZATION': f'Bearer {AccessToken.for_user(user)}'}


@pytest.fixture
def workspace(tmp_path, mocker):
    """Send the app workspace to tmp_path and stub the database lookup the access check needs."""
    mock_app = mocker.patch('tethysapp.tribs.controllers.uploads.app')
    mock_app.get_app_workspace.return_value.path = str(tmp_path)
    return tmp_path


@pytest.fixture
def access(mocker):
    """The project access decision; True unless a test sets ``return_value``."""
    return mocker.patch('tethysapp.tribs.controllers.uploads.user_can_access_project', return_value=True)


def _post_chunk(headers, action_id, file_name='a.txt', curr=1, num=1, data=b'hello', project_id=PROJECT_ID):
    request = APIRequestFactory().post(
        f'/apps/tribs/project/{project_id}/upload/chunk/',
        {
            'forActionId': action_id,
            'fileName': file_name,
            'currChunk': curr,
            'numChunks': num,
            'chunk': SimpleUploadedFile('blob', data),
        },
        format='multipart',
        **headers,
    )
    return _upload_chunk(request, resource_id=project_id)


def _post_complete(headers, action_id, files, project_id=PROJECT_ID):
    request = APIRequestFactory().post(
        f'/apps/tribs/project/{project_id}/upload/complete/',
        json.dumps({
            'forActionId': action_id,
            'files': files
        }),
        content_type='application/json',
        **headers,
    )
    return _upload_complete(request, resource_id=project_id)


def test_urls_are_registered():
    """Tethys registers the views with the patterns above. Run in a subprocess: registration reloads modules."""
    script = (
        'import json, django; django.setup()\n'
        'from tethysapp.tribs.app import Tribs\n'
        'print(json.dumps({u.name: u.url for u in Tribs().registered_url_maps if u.name in %r}))' % list(URL_PATTERNS)
    )
    result = subprocess.run([sys.executable, '-c', script], capture_output=True, text=True, check=True)

    assert json.loads(result.stdout.strip().splitlines()[-1]) == URL_PATTERNS


@pytest.mark.parametrize('view', [upload_chunk, upload_complete, resolve_srs])
def test_registered_views_are_async_and_csrf_exempt(view):
    assert asyncio.iscoroutinefunction(view)
    assert getattr(view, 'csrf_exempt', False)


@pytest.mark.asyncio
async def test_view_runs_off_the_shared_sync_thread():
    """Work in the view must not hold the thread Django shares with the websocket's database calls."""
    seen = {}

    def spy_view(request, resource_id):
        seen['thread'] = threading.current_thread()
        return f'response for {resource_id}'

    shared_thread = await sync_to_async(threading.current_thread, thread_sensitive=True)()

    result = await _off_shared_thread(spy_view)(request=object(), resource_id='p1')

    assert result == 'response for p1'
    assert seen['thread'] is not shared_thread


@pytest_asyncio.fixture
async def close_shared_thread_connections():
    """Close the database connections a routed request opens on Django's shared sync thread.

    Django's test client disconnects the request_finished handler that closes them, so they would outlive this test,
    and the next test to run code on that thread would find an open connection outside its database access.
    """
    yield
    await sync_to_async(connections.close_all, thread_sensitive=True)()


@pytest.mark.asyncio
@pytest.mark.django_db(transaction=True)
@pytest.mark.urls(__name__)
async def test_routed_request_passes_csrf_and_completes(
    django_user_model, workspace, access, close_shared_thread_connections
):
    """A token request through Django's async handler and CSRF middleware, without a CSRF token."""
    user = await database_sync_to_async(django_user_model.objects.create_user)(username='routed', password='p')
    headers = {'headers': {'Authorization': f'Bearer {AccessToken.for_user(user)}'}}
    client = AsyncClient(enforce_csrf_checks=True)
    action_id = str(uuid.uuid4())

    chunk = await client.post(
        f'/project/{PROJECT_ID}/upload/chunk/',
        {
            'forActionId': action_id,
            'fileName': 'a.txt',
            'currChunk': 1,
            'numChunks': 1,
            'chunk': SimpleUploadedFile('blob', b'hi')
        },
        **headers,
    )
    complete = await client.post(
        f'/project/{PROJECT_ID}/upload/complete/',
        {
            'forActionId': action_id,
            'files': [{
                'name': 'a.txt',
                'numChunks': 1
            }]
        },
        content_type='application/json',
        **headers,
    )
    anonymous = await client.post(f'/project/{PROJECT_ID}/upload/complete/', {}, content_type='application/json')

    assert chunk.status_code == 200
    assert complete.status_code == 200
    assert complete.json() == {'fileNames': ['a.txt']}
    assert anonymous.status_code == 401


def test_upload_in_pieces_then_complete(auth_header, workspace, access, user):
    action_id = str(uuid.uuid4())

    assert _post_chunk(auth_header, action_id, curr=2, num=2, data=b' world').status_code == 200
    assert _post_chunk(auth_header, action_id, curr=1, num=2, data=b'hello').status_code == 200
    response = _post_complete(auth_header, action_id, [{'name': 'a.txt', 'numChunks': 2}])

    assert response.status_code == 200
    assert response.data == {'fileNames': ['a.txt']}
    upload_dir = uploads.get_uploads_dir(workspace, PROJECT_ID, action_id)
    assert (upload_dir / 'a.txt').read_bytes() == b'hello world'
    # The access check ran for the authenticated user on this project
    assert access.call_args.args[1] == user
    assert access.call_args.args[2] == PROJECT_ID


@pytest.mark.parametrize('headers', [{}, {'HTTP_AUTHORIZATION': 'Bearer not-a-token'}])
def test_requests_without_a_valid_token_are_refused(db, headers, workspace, access):
    action_id = str(uuid.uuid4())

    assert _post_chunk(headers, action_id).status_code == 401
    assert _post_complete(headers, action_id, [{'name': 'a.txt', 'numChunks': 1}]).status_code == 401
    assert not (workspace / 'uploads').exists()
    access.assert_not_called()


def test_users_without_project_access_are_refused(auth_header, workspace, access):
    access.return_value = False
    action_id = str(uuid.uuid4())

    assert _post_chunk(auth_header, action_id).status_code == 403
    assert _post_complete(auth_header, action_id, [{'name': 'a.txt', 'numChunks': 1}]).status_code == 403
    assert not (workspace / 'uploads').exists()


@pytest.mark.parametrize(
    'project_id, action_id', [
        (PROJECT_ID, '../../etc'),
        (PROJECT_ID, ''),
        ('../..', str(uuid.uuid4())),
    ]
)
def test_non_uuid_ids_are_refused(auth_header, workspace, access, project_id, action_id):
    response = _post_chunk(auth_header, action_id, project_id=project_id)

    assert response.status_code == 400
    assert 'Invalid' in response.data['error']
    assert not (workspace / 'uploads').exists()


def test_unsafe_file_name_is_refused(auth_header, workspace, access):
    response = _post_chunk(auth_header, str(uuid.uuid4()), file_name='../evil.txt')

    assert response.status_code == 400
    assert 'Unsafe' in response.data['error']
    assert not list(workspace.rglob('*evil*'))


def test_missing_chunk_field_is_refused(auth_header, workspace, access):
    request = APIRequestFactory().post(
        f'/apps/tribs/project/{PROJECT_ID}/upload/chunk/',
        {
            'forActionId': str(uuid.uuid4()),
            'fileName': 'a.txt',
            'currChunk': 1,
            'numChunks': 1
        },
        format='multipart',
        **auth_header,
    )
    response = _upload_chunk(request, resource_id=PROJECT_ID)

    assert response.status_code == 400
    assert 'chunk' in response.data['error']


def test_oversized_chunk_is_refused(auth_header, workspace, access, mocker):
    mocker.patch.object(uploads, 'MAX_CHUNK_BYTES', 4)

    response = _post_chunk(auth_header, str(uuid.uuid4()), data=b'12345')

    assert response.status_code == 413
    assert not (workspace / 'uploads').exists()


def test_non_object_json_body_is_refused(auth_header, workspace, access):
    request = APIRequestFactory().post(
        f'/apps/tribs/project/{PROJECT_ID}/upload/complete/',
        json.dumps(['a.txt']),
        content_type='application/json',
        **auth_header,
    )
    response = _upload_complete(request, resource_id=PROJECT_ID)

    assert response.status_code == 400
    assert 'JSON object' in response.data['error']


def test_complete_with_missing_piece_is_refused(auth_header, workspace, access):
    action_id = str(uuid.uuid4())
    _post_chunk(auth_header, action_id, curr=1, num=2)

    response = _post_complete(auth_header, action_id, [{'name': 'a.txt', 'numChunks': 2}])

    assert response.status_code == 400
    assert 'missing pieces' in response.data['error']


PAYSON_PRJ = (
    'PROJCS["UTM Zone 12, Northern Hemisphere",GEOGCS["NAD83",DATUM["North_American_Datum_1983",SPHEROID["GRS 1980",'
    '6378137,298.257222101]],PRIMEM["Greenwich",0],UNIT["Degree",0.0174532925199433]],'
    'PROJECTION["Transverse_Mercator"],PARAMETER["latitude_of_origin",0],PARAMETER["central_meridian",-111],'
    'PARAMETER["scale_factor",0.9996],PARAMETER["false_easting",500000],PARAMETER["false_northing",0],'
    'UNIT["Meter",1]]'
)


def _post_resolve_srs(headers, body, project_id=PROJECT_ID):
    request = APIRequestFactory().post(
        f'/apps/tribs/project/{project_id}/upload/resolve-srs/',
        json.dumps(body),
        content_type='application/json',
        **headers,
    )
    return _resolve_srs(request, resource_id=project_id)


def test_resolve_srs_names_the_epsg_code_of_a_prj(auth_header, workspace, access):
    response = _post_resolve_srs(auth_header, {'wkt': PAYSON_PRJ})

    assert response.status_code == 200
    assert response.data == {'srid': 26912, 'name': 'NAD83 / UTM zone 12N'}
    assert access.call_args.args[2] == PROJECT_ID


def test_resolve_srs_answers_null_for_wkt_without_an_epsg_code(auth_header, workspace, access):
    response = _post_resolve_srs(auth_header, {'wkt': 'not WKT'})

    assert response.status_code == 200
    assert response.data == {'srid': None, 'name': None}


@pytest.mark.parametrize('headers', [{}, {'HTTP_AUTHORIZATION': 'Bearer not-a-token'}])
def test_resolve_srs_without_a_valid_token_is_refused(db, headers, workspace, access):
    assert _post_resolve_srs(headers, {'wkt': PAYSON_PRJ}).status_code == 401
    access.assert_not_called()


def test_resolve_srs_for_a_user_without_project_access_is_refused(auth_header, workspace, access):
    access.return_value = False

    assert _post_resolve_srs(auth_header, {'wkt': PAYSON_PRJ}).status_code == 403


@pytest.mark.parametrize(
    'body, project_id, error', [
        (['wkt'], PROJECT_ID, 'JSON object'),
        ({}, PROJECT_ID, '"wkt"'),
        (dict(wkt=4326), PROJECT_ID, '"wkt"'),
        (dict(wkt='  '), PROJECT_ID, '"wkt"'),
        (dict(wkt='x' * (MAX_WKT_CHARS + 1)), PROJECT_ID, 'longer than'),
        (dict(wkt=PAYSON_PRJ), '../..', 'Invalid project id'),
    ]
)
def test_resolve_srs_refuses_a_bad_request(auth_header, workspace, access, body, project_id, error):
    response = _post_resolve_srs(auth_header, body, project_id=project_id)

    assert response.status_code == 400
    assert error in response.data['error']
    access.assert_not_called()
