import io
import re
import uuid
import zipfile

import pytest

from tethysapp.tribs import uploads

PROJECT_ID = str(uuid.uuid4())
ACTION_ID = str(uuid.uuid4())


def _write(upload_dir, name, curr, num, data):
    uploads.write_chunk(upload_dir, name, curr, num, io.BytesIO(data))


def _zip_bytes(entries):
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, 'w') as zf:
        for arcname, content in entries.items():
            zf.writestr(arcname, content)
    return buf.getvalue()


def _files_in(directory):
    return sorted(p.relative_to(directory).as_posix() for p in directory.rglob('*') if p.is_file())


def _folders_in(directory):
    return sorted(p.relative_to(directory).as_posix() for p in directory.rglob('*') if p.is_dir())


# get_uploads_dir


def test_get_uploads_dir(tmp_path):
    assert uploads.get_uploads_dir(tmp_path, PROJECT_ID, ACTION_ID) == tmp_path / 'uploads' / PROJECT_ID / ACTION_ID


@pytest.mark.parametrize(
    'project_id, action_id', [
        ('../../etc', ACTION_ID),
        (PROJECT_ID, '../other'),
        (PROJECT_ID, None),
        (None, ACTION_ID),
    ]
)
def test_get_uploads_dir_rejects_non_uuid_ids(tmp_path, project_id, action_id):
    with pytest.raises(ValueError, match='Invalid'):
        uploads.get_uploads_dir(tmp_path, project_id, action_id)


# write_chunk


@pytest.mark.parametrize('file_name', ['', '.', '..', '../evil.txt', 'sub/evil.txt', '/abs/evil.txt', None, 5])
def test_write_chunk_rejects_unsafe_file_names(tmp_path, file_name):
    with pytest.raises(ValueError, match='Unsafe'):
        _write(tmp_path, file_name, 1, 1, b'x')
    assert list(tmp_path.iterdir()) == []


@pytest.mark.parametrize('curr, num', [(0, 1), (1, 0), (-1, 2), ('a', 2), (True, 2), (3, 2), (1.5, 2)])
def test_write_chunk_rejects_bad_piece_numbers(tmp_path, curr, num):
    with pytest.raises(ValueError):
        _write(tmp_path, 'a.txt', curr, num, b'x')


def test_write_chunk_accepts_form_field_strings(tmp_path):
    _write(tmp_path, 'a.txt', '2', '3', b'x')
    assert _files_in(tmp_path) == ['_a.txt.chunk.2']


def test_write_chunk_resend_replaces_piece(tmp_path):
    _write(tmp_path, 'a.txt', 1, 1, b'first')
    _write(tmp_path, 'a.txt', 1, 1, b'second')
    assert (tmp_path / '_a.txt.chunk.1').read_bytes() == b'second'
    assert _files_in(tmp_path) == ['_a.txt.chunk.1']


# complete_upload


def test_complete_upload_joins_pieces_received_out_of_order(tmp_path):
    _write(tmp_path, 'a.txt', 3, 3, b'C')
    _write(tmp_path, 'a.txt', 1, 3, b'A')
    _write(tmp_path, 'b.txt', 1, 1, b'only')
    _write(tmp_path, 'a.txt', 2, 3, b'B')

    names = uploads.complete_upload(tmp_path, [{'name': 'a.txt', 'numChunks': 3}, {'name': 'b.txt', 'numChunks': 1}])

    assert names == ['a.txt', 'b.txt']
    assert (tmp_path / 'a.txt').read_bytes() == b'ABC'
    assert (tmp_path / 'b.txt').read_bytes() == b'only'
    assert _files_in(tmp_path) == ['a.txt', 'b.txt']


def test_complete_upload_missing_piece_changes_nothing(tmp_path):
    _write(tmp_path, 'a.txt', 1, 2, b'A')

    with pytest.raises(ValueError, match=r'missing pieces: a.txt #2'):
        uploads.complete_upload(tmp_path, [{'name': 'a.txt', 'numChunks': 2}])

    assert _files_in(tmp_path) == ['_a.txt.chunk.1']


@pytest.mark.parametrize(
    'files, message',
    [
        (None, 'files must be a non-empty list'),
        ([], 'files must be a non-empty list'),
        (['a.txt'], 'Invalid files entry: a.txt'),
        ([{
            'name': '../a.txt',
            'numChunks': 1
        }], 'Unsafe file name: "../a.txt"'),
        ([{
            'name': 'a.txt',
            'numChunks': 0
        }], 'Invalid numChunks: 0'),
        ([{
            'name': 'a.txt'
        }], 'Invalid numChunks: None'),
        ([{
            'name': 'a.txt',
            'numChunks': 1
        }, {
            'name': 'a.txt',
            'numChunks': 1
        }], 'More than one file is named "a.txt"'),
    ],
    ids=['none', 'empty', 'not-a-dict', 'unsafe-name', 'zero-pieces', 'no-piece-count', 'duplicate-name'],
)
def test_complete_upload_rejects_malformed_file_lists(tmp_path, files, message):
    with pytest.raises(ValueError, match=re.escape(message)):
        uploads.complete_upload(tmp_path, files)


def test_complete_upload_unpacks_and_flattens_zip(tmp_path):
    _write(tmp_path, 'model.zip', 1, 1, _zip_bytes({'model/data/input.txt': 'in', 'readme.txt': 'r'}))

    names = uploads.complete_upload(tmp_path, [{'name': 'model.zip', 'numChunks': 1}])

    assert names == ['input.txt', 'readme.txt']
    assert (tmp_path / 'input.txt').read_text() == 'in'
    assert not (tmp_path / 'model.zip').exists()


@pytest.mark.parametrize(
    'entries',
    [
        {
            '../../evil.txt': 'pwned'
        },
        {
            'safe.txt': 'ok',
            '../../evil.txt': 'pwned'
        },
    ],
    ids=['traversal-only', 'safe-member-first'],
)
def test_complete_upload_rejects_zip_path_traversal(tmp_path, entries):
    upload_dir = tmp_path / 'upload'
    _write(upload_dir, 'evil.zip', 1, 1, _zip_bytes(entries))

    with pytest.raises(ValueError) as exc:
        uploads.complete_upload(upload_dir, [{'name': 'evil.zip', 'numChunks': 1}])

    assert str(exc.value) == 'Zip file "evil.zip" can\'t be used: "../../evil.txt" would be unpacked outside its folder'

    # Nothing is unpacked, not even a safe member listed before the bad one
    assert not (tmp_path / 'evil.txt').exists()
    assert _files_in(tmp_path) == ['upload/evil.zip']


# flatten_directory


def test_flatten_directory_keeps_existing_top_level_file(tmp_path):
    (tmp_path / 'a.txt').write_text('top')
    (tmp_path / 'sub').mkdir()
    (tmp_path / 'sub' / 'a.txt').write_text('nested')
    (tmp_path / 'sub' / 'b.txt').write_text('b')

    uploads.flatten_directory(tmp_path)

    assert (tmp_path / 'a.txt').read_text() == 'top'
    assert _files_in(tmp_path) == ['a.txt', 'b.txt', 'sub/a.txt']


def test_flatten_directory_removes_emptied_folders_and_keeps_one_still_holding_a_file(tmp_path):
    (tmp_path / 'a.txt').write_text('top')
    (tmp_path / 'kept' / 'deeper').mkdir(parents=True)
    (tmp_path / 'kept' / 'a.txt').write_text('name taken at the top')
    (tmp_path / 'kept' / 'deeper' / 'c.txt').write_text('c')
    (tmp_path / 'gone' / 'deeper' / 'empty').mkdir(parents=True)
    (tmp_path / 'gone' / 'deeper' / 'd.txt').write_text('d')

    uploads.flatten_directory(tmp_path)

    assert _files_in(tmp_path) == ['a.txt', 'c.txt', 'd.txt', 'kept/a.txt']
    assert _folders_in(tmp_path) == ['kept']


def test_complete_upload_leaves_no_folders_from_a_zip(tmp_path):
    _write(
        tmp_path,
        'shapes.zip',
        1,
        1,
        _zip_bytes(
            {
                'shapes/': '',
                'shapes/empty/': '',  # folder entries, as Finder and Windows write them
                'shapes/data/geometry/w.shp': 'shp',
                'shapes/data/attributes/w.dbf': 'dbf',
                'shapes/w.prj': 'prj',
            }
        )
    )

    names = uploads.complete_upload(tmp_path, [{'name': 'shapes.zip', 'numChunks': 1}])

    assert names == ['w.dbf', 'w.prj', 'w.shp']
    assert _folders_in(tmp_path) == []


@pytest.mark.parametrize('entries', [{'only/': '', 'only/folders/': ''}, {}], ids=['only-folders', 'empty'])
def test_complete_upload_refuses_upload_left_with_no_files(tmp_path, entries):
    _write(tmp_path, 'nothing.zip', 1, 1, _zip_bytes(entries))

    with pytest.raises(ValueError, match='The upload has no files'):
        uploads.complete_upload(tmp_path, [{'name': 'nothing.zip', 'numChunks': 1}])


@pytest.mark.parametrize(
    'name, data', [
        ('not-a-zip.zip', b'This is a text file with a .zip name.'),
        ('cut-in-half.ZIP', _zip_bytes({'a.txt': 'hello world ' * 100})[:100]),
    ],
    ids=['text', 'truncated-uppercase-extension']
)
def test_complete_upload_refuses_zip_named_file_that_is_not_a_zip(tmp_path, name, data):
    _write(tmp_path, name, 1, 1, data)

    with pytest.raises(ValueError, match=f'Zip file "{name}" is not a valid zip file'):
        uploads.complete_upload(tmp_path, [{'name': name, 'numChunks': 1}])

    assert (tmp_path / name).read_bytes() == data


@pytest.mark.parametrize(
    'entries, shown', [
        ({
            'data': 'file',
            'data/a.txt': 'in a folder'
        }, 'data'),
        ({
            'data/a.txt': 'in a folder',
            'data': 'file'
        }, 'data'),
        ({
            'data': 'file',
            'data/': ''
        }, 'data'),
        ({
            'model/data': 'file',
            'model/data/a.txt': 'in a folder'
        }, 'model/data'),
        ({
            './data': 'file',
            'data//a.txt': 'in a folder'
        }, 'data'),
    ],
    ids=['file-first', 'folder-first', 'folder-entry', 'nested', 'names-extract-normalizes']
)
def test_complete_upload_refuses_zip_with_file_and_folder_of_one_name(tmp_path, entries, shown):
    _write(tmp_path, 'z.zip', 1, 1, _zip_bytes(entries))

    message = f'Zip file "z.zip" holds a file and a folder both named "{shown}"'
    with pytest.raises(ValueError, match=re.escape(message)):
        uploads.complete_upload(tmp_path, [{'name': 'z.zip', 'numChunks': 1}])

    assert _files_in(tmp_path) == ['z.zip']  # nothing unpacked


@pytest.mark.parametrize(
    'files, message', [
        (
            {
                'data': b'plain file',
                'z.zip': _zip_bytes({'data/a.txt': 'in a folder'})
            }, '"data" is a file in the uploaded files and a folder in zip file "z.zip"'
        ),
        (
            {
                'a.zip': _zip_bytes({'data': 'file'}),
                'b.zip': _zip_bytes({'data/a.txt': 'in a folder'})
            }, '"data" is a file in zip file "a.zip" and a folder in zip file "b.zip"'
        ),
    ],
    ids=['uploaded-file-and-zip-folder', 'two-zips']
)
def test_complete_upload_refuses_file_and_folder_of_one_name_across_files(tmp_path, files, message):
    for name, data in files.items():
        _write(tmp_path, name, 1, 1, data)

    with pytest.raises(ValueError, match=re.escape(message)):
        uploads.complete_upload(tmp_path, [{'name': name, 'numChunks': 1} for name in files])

    assert _files_in(tmp_path) == sorted(files)  # nothing unpacked


def test_complete_upload_accepts_file_and_folder_with_different_names(tmp_path):
    _write(tmp_path, 'z.zip', 1, 1, _zip_bytes({'data.txt': 'file', 'data/a.txt': 'in a folder'}))

    names = uploads.complete_upload(tmp_path, [{'name': 'z.zip', 'numChunks': 1}])

    assert names == ['a.txt', 'data.txt']


@pytest.mark.parametrize(
    'entries', [
        {
            'data': 'file',
            'data/a.txt': 'in a folder'
        },
        {
            'data/a.txt': 'in a folder',
            'data': 'file'
        },
        {
            'data': 'file',
            'data/': ''
        },
    ],
    ids=['not-a-directory', 'is-a-directory', 'file-exists']
)
def test_extract_zip_files_refuses_file_and_folder_clash_without_server_path(tmp_path, entries):
    # check_zip_files refuses these. Names differing only in case reach extract_zip_files on a disk that ignores case.
    zip_path = tmp_path / 'z.zip'
    zip_path.write_bytes(_zip_bytes(entries))

    message = 'Zip file "z.zip" could not be unpacked: .*a file and a folder may share a name'
    with pytest.raises(ValueError, match=message) as excinfo:
        uploads.extract_zip_files([zip_path], tmp_path)

    assert str(tmp_path) not in str(excinfo.value)


# Limits and refusals added after review


def test_get_uploads_dir_rejects_non_canonical_uuid(tmp_path):
    with pytest.raises(ValueError, match='Invalid forActionId'):
        uploads.get_uploads_dir(tmp_path, PROJECT_ID, ACTION_ID.upper())


def test_write_chunk_rejects_too_many_pieces(tmp_path):
    with pytest.raises(ValueError, match='numChunks'):
        _write(tmp_path, 'a.txt', 1, uploads.MAX_CHUNKS + 1, b'x')


def test_write_chunk_rejects_long_file_name(tmp_path):
    with pytest.raises(ValueError, match='longer than'):
        _write(tmp_path, 'a' * (uploads.MAX_NAME_BYTES + 1), 1, 1, b'x')


@pytest.mark.parametrize(
    'files, message',
    [
        ([{
            'name': 'a.txt',
            'numChunks': uploads.MAX_CHUNKS + 1
        }], f'Invalid numChunks: {uploads.MAX_CHUNKS + 1}'),
        (
            [{
                'name': f'{i}.txt',
                'numChunks': 1
            } for i in range(uploads.MAX_FILES + 1)], f'An upload may have at most {uploads.MAX_FILES} files'
        ),
    ],
    ids=['too-many-pieces', 'too-many-files'],
)
def test_complete_upload_rejects_over_limit_requests(tmp_path, files, message):
    with pytest.raises(ValueError, match=re.escape(message)):
        uploads.complete_upload(tmp_path, files)


def test_complete_upload_missing_message_is_truncated(tmp_path):
    with pytest.raises(ValueError) as exc:
        uploads.complete_upload(tmp_path, [{'name': 'a.txt', 'numChunks': 50}])

    assert str(exc.value).endswith(f'and {50 - uploads.MAX_MISSING_LISTED} more')


def test_complete_upload_removes_stray_pieces(tmp_path):
    # Piece 3 is left from an earlier attempt that split the file into 3 pieces
    _write(tmp_path, 'a.txt', 3, 3, b'old')
    _write(tmp_path, 'a.txt', 1, 2, b'A')
    _write(tmp_path, 'a.txt', 2, 2, b'B')

    names = uploads.complete_upload(tmp_path, [{'name': 'a.txt', 'numChunks': 2}])

    assert names == ['a.txt']
    assert _files_in(tmp_path) == ['a.txt']


def test_combine_chunks_reports_pieces_taken_by_another_request(tmp_path):
    _write(tmp_path, 'a.txt', 1, 2, b'A')  # piece 2 is gone

    with pytest.raises(ValueError, match='disappeared'):
        uploads.combine_chunks(tmp_path, 'a.txt', 2)

    assert not (tmp_path / 'a.txt').exists()
    assert not list(tmp_path.glob('.*.tmp'))


def _encrypted_flag_zip():
    """A zip whose entry is marked encrypted. zipfile clears the flag when writing, so set it in the bytes."""
    data = bytearray(_zip_bytes({'secret.txt': 'not really encrypted'}))
    local_header = data.index(b'PK\x03\x04')
    central_entry = data.index(b'PK\x01\x02')
    data[local_header + 6] |= 0x1  # general purpose flag, local file header
    data[central_entry + 8] |= 0x1  # general purpose flag, central directory entry
    return bytes(data)


def test_complete_upload_refuses_encrypted_zip_before_unpacking_any(tmp_path):
    _write(tmp_path, 'good.zip', 1, 1, _zip_bytes({'inside.txt': 'ok'}))
    _write(tmp_path, 'secret.zip', 1, 1, _encrypted_flag_zip())

    with pytest.raises(ValueError, match='encrypted'):
        uploads.complete_upload(
            tmp_path, [{
                'name': 'good.zip',
                'numChunks': 1
            }, {
                'name': 'secret.zip',
                'numChunks': 1
            }]
        )

    # Neither zip was unpacked
    assert _files_in(tmp_path) == ['good.zip', 'secret.zip']


def test_complete_upload_refuses_unsupported_compression(tmp_path, mocker):
    # Stand-in for Deflate64, which Python can't write: treat Deflate as unsupported
    mocker.patch.object(uploads, 'SUPPORTED_ZIP_COMPRESSION', {zipfile.ZIP_STORED})
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, 'w', compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr('a.txt', 'x' * 100)
    _write(tmp_path, 'deflated.zip', 1, 1, buf.getvalue())

    with pytest.raises(ValueError, match='unsupported compression'):
        uploads.complete_upload(tmp_path, [{'name': 'deflated.zip', 'numChunks': 1}])


def test_complete_upload_refuses_zip_with_bad_crc(tmp_path):
    data = bytearray(_zip_bytes({'a.txt': 'hello world'}))  # stored, so the content appears as-is
    offset = data.index(b'hello world')
    data[offset] ^= 0xFF
    _write(tmp_path, 'damaged.zip', 1, 1, bytes(data))

    with pytest.raises(ValueError, match='could not be unpacked'):
        uploads.complete_upload(tmp_path, [{'name': 'damaged.zip', 'numChunks': 1}])


def test_complete_upload_keeps_listed_file_named_like_a_piece(tmp_path):
    _write(tmp_path, '_x.chunk.3', 1, 1, b'real file')

    names = uploads.complete_upload(tmp_path, [{'name': '_x.chunk.3', 'numChunks': 1}])

    assert names == ['_x.chunk.3']
    assert (tmp_path / '_x.chunk.3').read_bytes() == b'real file'


def test_complete_upload_refuses_zip_with_broken_deflate_stream(tmp_path):
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, 'w', compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr('a.txt', 'hello world ' * 100)
    data = bytearray(buf.getvalue())
    # Overwrite the start of the compressed data (just after the 30-byte local header and the file name)
    start = 30 + len('a.txt')
    data[start:start + 8] = b'\xff' * 8
    _write(tmp_path, 'deflate.zip', 1, 1, bytes(data))

    with pytest.raises(ValueError, match='could not be unpacked'):
        uploads.complete_upload(tmp_path, [{'name': 'deflate.zip', 'numChunks': 1}])
