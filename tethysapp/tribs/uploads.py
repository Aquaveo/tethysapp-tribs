"""Receive files uploaded to a project in pieces, then assemble and unpack them.

The client sends each file in numbered pieces (chunks), then asks for the upload to be completed. The files land in
``<app workspace>/uploads/<project id>/<action id>/``, where the action that uses them (such as DATASET_CREATE)
finds them by its action id.

Pieces may arrive in any order and in parallel, possibly in different server processes, so each one is written to a
temporary name and renamed into place. Completing the upload checks that every piece of every file is there before
joining them, and checks every zip file before unpacking any of them.
"""
import logging
import lzma
import os
import re
import shutil
import uuid
import zipfile
import zlib
from pathlib import Path

log = logging.getLogger(__name__)

CHUNK_FILE_TEMPLATE = '_{file_name}.chunk.{curr_chunk}'
CHUNK_FILE_PATTERN = re.compile(r'^_.+\.chunk\.\d+$')

# Largest piece accepted in one request. The client sends smaller pieces; this only bounds what a request can write.
MAX_CHUNK_BYTES = 64 * 1024 * 1024
# Most pieces one file may have, and most files one upload may have. The largest file is MAX_CHUNKS times the
# client's piece size: 16 GB at the 16 MB pieces the browser sends.
MAX_CHUNKS = 1024
MAX_FILES = 500
# Longest file name accepted, in bytes. Leaves room for the piece and temporary-file decorations within the usual
# 255-byte file name limit.
MAX_NAME_BYTES = 200
# How many missing pieces an error message names.
MAX_MISSING_LISTED = 10

# Compression methods Python's zipfile can read.
SUPPORTED_ZIP_COMPRESSION = {zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED, zipfile.ZIP_BZIP2, zipfile.ZIP_LZMA}


def validate_uuid(value, label):
    """Return ``value`` if it is a UUID in canonical form (lowercase, with dashes), or raise ValueError.

    Used for ids that become directory names. Non-canonical forms are refused rather than rewritten, because the
    websocket side looks the directory up by the id exactly as the client sent it.
    """
    try:
        canonical = str(uuid.UUID(value))
    except (ValueError, TypeError, AttributeError):
        raise ValueError(f'Invalid {label}: {value}')
    if value != canonical:
        raise ValueError(f'Invalid {label}: {value}')
    return value


def safe_basename(value, label):
    """Return ``value`` if it is a bare file name: no directories, not "." or "..", not too long. Else ValueError."""
    if not isinstance(value, str) or value in ('', '.', '..') or value != os.path.basename(value):
        raise ValueError(f'Unsafe {label}: "{value}"')
    if len(value.encode('utf-8', errors='surrogatepass')) > MAX_NAME_BYTES:
        raise ValueError(f'Unsafe {label}: longer than {MAX_NAME_BYTES} bytes')
    return value


def positive_int(value, label, maximum):
    """Return ``value`` as an int from 1 to ``maximum``, or raise ValueError. Accepts ints and digit strings."""
    if isinstance(value, bool):
        raise ValueError(f'Invalid {label}: {value}')
    if isinstance(value, str) and value.isdigit():
        value = int(value)
    if not isinstance(value, int) or not 1 <= value <= maximum:
        raise ValueError(f'Invalid {label}: {value}')
    return value


def get_uploads_dir(app_workspace_path, project_id, action_id):
    """Return the upload directory for one action of one project. Both ids are validated as UUIDs."""
    project_id = validate_uuid(project_id, 'project id')
    action_id = validate_uuid(action_id, 'forActionId')
    return Path(app_workspace_path) / 'uploads' / project_id / action_id


def chunk_path(upload_dir, file_name, curr_chunk):
    return Path(upload_dir) / CHUNK_FILE_TEMPLATE.format(file_name=file_name, curr_chunk=curr_chunk)


def write_chunk(upload_dir, file_name, curr_chunk, num_chunks, source):
    """Write one piece of a file.

    Args:
        upload_dir: The action's upload directory; created if missing.
        file_name: Bare name of the file the piece belongs to.
        curr_chunk: The piece's number, from 1.
        num_chunks: How many pieces the file has.
        source: A readable binary file object holding the piece.
    """
    file_name = safe_basename(file_name, 'fileName')
    curr_chunk = positive_int(curr_chunk, 'currChunk', MAX_CHUNKS)
    num_chunks = positive_int(num_chunks, 'numChunks', MAX_CHUNKS)
    if curr_chunk > num_chunks:
        raise ValueError(f'currChunk {curr_chunk} exceeds numChunks {num_chunks}')

    upload_dir = Path(upload_dir)
    upload_dir.mkdir(parents=True, exist_ok=True)
    target = chunk_path(upload_dir, file_name, curr_chunk)
    # Write to a unique temporary name, then rename: a reader never sees a partly written piece, and a piece sent
    # twice (a retry) replaces the first copy whole.
    tmp = upload_dir / f'.{target.name}.{uuid.uuid4().hex}.tmp'
    try:
        with open(tmp, 'wb') as f:
            shutil.copyfileobj(source, f)
        os.replace(tmp, target)
    finally:
        tmp.unlink(missing_ok=True)


def complete_upload(upload_dir, files):
    """Join each file's pieces, unpack zip files and flatten the directory.

    Args:
        upload_dir: The action's upload directory.
        files: List of ``{'name': <bare file name>, 'numChunks': <int>}``, one per uploaded file.

    Returns:
        The sorted names of the files now in the upload directory.

    Raises:
        ValueError: if an entry is malformed, a piece is missing or a zip file can't be unpacked safely.
    """
    upload_dir = Path(upload_dir)
    if not isinstance(files, list) or not files:
        raise ValueError('files must be a non-empty list')
    if len(files) > MAX_FILES:
        raise ValueError(f'An upload may have at most {MAX_FILES} files')

    expected = {}
    for entry in files:
        if not isinstance(entry, dict):
            raise ValueError(f'Invalid files entry: {entry}')
        name = safe_basename(entry.get('name'), 'file name')
        if name in expected:
            # Pieces are stored by file name, so two files with one name would have overwritten each other's pieces.
            raise ValueError(f'More than one file is named "{name}"')
        expected[name] = positive_int(entry.get('numChunks'), 'numChunks', MAX_CHUNKS)

    # Check every piece is present before changing anything, so a failed check can be retried after re-sending.
    missing = [
        f'{name} #{i}' for name, num_chunks in expected.items()
        for i in range(1, num_chunks + 1) if not chunk_path(upload_dir, name, i).is_file()
    ]
    if missing:
        listed = ', '.join(missing[:MAX_MISSING_LISTED])
        more = f' and {len(missing) - MAX_MISSING_LISTED} more' if len(missing) > MAX_MISSING_LISTED else ''
        raise ValueError(f'Upload is missing pieces: {listed}{more}')

    for name, num_chunks in expected.items():
        combine_chunks(upload_dir, name, num_chunks)
    _remove_stray_pieces(upload_dir, keep=expected)

    uploaded = [upload_dir / name for name in expected]
    check_zip_files(uploaded, upload_dir)
    extract_zip_files(uploaded, upload_dir)
    flatten_directory(upload_dir)
    names = sorted(p.name for p in upload_dir.iterdir() if p.is_file())
    if not names:
        # An empty zip, or one holding only folders: the dataset would have nothing in it
        raise ValueError('The upload has no files; its zip files are empty or hold only folders')
    log.debug(f'Upload complete in "{upload_dir}": {names}')
    return names


def combine_chunks(upload_dir, file_name, num_chunks):
    """Join pieces 1..num_chunks of a file into the file, then delete the pieces."""
    upload_dir = Path(upload_dir)
    combined = upload_dir / file_name
    tmp = upload_dir / f'.{file_name}.{uuid.uuid4().hex}.tmp'
    try:
        with open(tmp, 'wb') as out:
            for i in range(1, num_chunks + 1):
                with open(chunk_path(upload_dir, file_name, i), 'rb') as piece:
                    shutil.copyfileobj(piece, out)
        os.replace(tmp, combined)
    except FileNotFoundError:
        # The presence check passed, so another request completing the same upload took the pieces.
        raise ValueError(f'Pieces of "{file_name}" disappeared; the upload may already have been completed')
    finally:
        tmp.unlink(missing_ok=True)
    for i in range(1, num_chunks + 1):
        chunk_path(upload_dir, file_name, i).unlink(missing_ok=True)


def _remove_stray_pieces(upload_dir, keep):
    """Delete pieces no listed file used (e.g. left from an earlier attempt), so they aren't taken for files.

    Files named in ``keep`` are left alone, in case an uploaded file's own name looks like a piece.
    """
    for path in Path(upload_dir).iterdir():
        if path.is_file() and CHUNK_FILE_PATTERN.match(path.name) and path.name not in keep:
            log.warning(f'Removing unused upload piece: "{path.name}"')
            path.unlink(missing_ok=True)


def check_zip_files(uploaded_files, target_dir):
    """Check that each zip file among ``uploaded_files`` can be unpacked safely into ``target_dir``.

    Refuses a file named ``.zip`` that isn't a zip file, and checks each zip's member paths, encryption and compression
    method, so a bad zip is refused before any zip is unpacked. Also refuses an upload in which one path would be both a
    file and a folder, such as a zip holding a file ``data`` and a folder ``data/``, or a zip folder named like another
    uploaded file: unpacking can't create both.

    Raises:
        ValueError: naming the problem.
    """
    target_path = os.path.abspath(target_dir)
    # For each path that unpacking makes a file or a folder (a tuple of names under target_dir), the zip it comes from,
    # or None for an uploaded file
    file_sources = {(Path(uploaded).name, ): None for uploaded in uploaded_files}
    folder_sources = {}
    for uploaded in uploaded_files:
        name = Path(uploaded).name
        if not zipfile.is_zipfile(uploaded):
            if name.lower().endswith('.zip'):
                # Otherwise it would be kept as a plain file, and the dataset would get a zip it can't read
                raise ValueError(f'Zip file "{name}" is not a valid zip file; it may be damaged or incomplete')
            continue
        try:
            with zipfile.ZipFile(uploaded, 'r') as zf:
                for info in zf.infolist():
                    member_path = os.path.abspath(os.path.join(target_path, info.filename))
                    if os.path.commonpath([target_path, member_path]) != target_path:
                        raise ValueError(
                            f'Zip file "{name}" can\'t be used: "{info.filename}" would be unpacked outside its folder'
                        )
                    if info.flag_bits & 0x1:
                        raise ValueError(f'Zip file "{name}" is encrypted; upload it without a password')
                    if info.compress_type not in SUPPORTED_ZIP_COMPRESSION:
                        raise ValueError(
                            f'Zip file "{name}" uses an unsupported compression method; re-create it with standard '
                            f'(Deflate) compression'
                        )
                    # The path extractall writes: it drops empty, "." and ".." parts
                    parts = tuple(part for part in info.filename.split('/') if part not in ('', '.', '..'))
                    for depth in range(1, len(parts)):
                        folder_sources.setdefault(parts[:depth], name)
                    if parts:
                        (folder_sources if info.is_dir() else file_sources).setdefault(parts, name)
        except zipfile.BadZipFile as e:
            raise ValueError(f'Zip file "{name}" is damaged: {e}')

    clashes = file_sources.keys() & folder_sources.keys()
    if clashes:
        path = min(clashes)
        shown = '/'.join(path)
        file_source, folder_source = file_sources[path], folder_sources[path]
        if file_source == folder_source:
            raise ValueError(
                f'Zip file "{folder_source}" holds a file and a folder both named "{shown}"; rename one of them'
            )
        in_file_source = f'zip file "{file_source}"' if file_source else 'the uploaded files'
        raise ValueError(
            f'"{shown}" is a file in {in_file_source} and a folder in zip file "{folder_source}"; rename one of them'
        )


def extract_zip_files(uploaded_files, target_dir):
    """Extract each zip file among ``uploaded_files`` into ``target_dir``, then delete it. Other files are left alone.

    Raises:
        ValueError: if a zip member would land outside ``target_dir`` (nothing from that zip is extracted), a zip
            turns out to be damaged while unpacking, or a file and a folder turn out to share a name.
    """
    target_path = os.path.abspath(target_dir)
    for uploaded in uploaded_files:
        if not zipfile.is_zipfile(uploaded):
            continue
        name = Path(uploaded).name
        log.debug(f'Extracting zipfile: "{uploaded}"')
        try:
            with zipfile.ZipFile(uploaded, 'r') as zf:
                for member in zf.namelist():
                    member_path = os.path.abspath(os.path.join(target_path, member))
                    if os.path.commonpath([target_path, member_path]) != target_path:
                        raise ValueError(
                            f'Zip file "{name}" can\'t be used: "{member}" would be unpacked outside its folder'
                        )
                zf.extractall(target_path)
        except (zipfile.BadZipFile, EOFError, RuntimeError, zlib.error, lzma.LZMAError) as e:
            # Damage only found while reading (a CRC mismatch, a broken Deflate or LZMA stream), or a problem
            # check_zip_files did not catch. RuntimeError includes NotImplementedError. OSError (e.g. a full disk) is
            # left to propagate: it is the server's problem, not the upload's.
            raise ValueError(f'Zip file "{name}" could not be unpacked: {e}')
        except (FileExistsError, IsADirectoryError, NotADirectoryError) as e:
            # A file and a folder with one name that check_zip_files did not see: names differing only in case, on a
            # disk that ignores case. Name the path within the upload, not on the server.
            where = os.path.relpath(e.filename, target_path) if e.filename else name
            raise ValueError(
                f'Zip file "{name}" could not be unpacked: {e.strerror}: "{where}"; a file and a folder may share a '
                f'name'
            )
        Path(uploaded).unlink()


def flatten_directory(target_dir):
    """Move every file in a subdirectory of ``target_dir`` up into ``target_dir``, then remove the emptied folders.

    A file whose name is already taken at the top level is left where it is, with a warning, and so is its folder.
    """
    target_dir = Path(target_dir)
    for file_path in sorted(target_dir.glob('**/*')):
        if not file_path.is_file() or file_path.parent == target_dir:
            continue
        destination = target_dir / file_path.name
        if destination.exists():
            log.warning(f'File "{file_path.name}" already exists in the root, skipping...')
            continue
        shutil.move(str(file_path), destination)

    # Deepest first, so a folder whose only contents were emptied folders is empty by the time it's reached
    folders = sorted((p for p in target_dir.glob('**/*') if p.is_dir()), key=lambda p: len(p.parts), reverse=True)
    for folder in folders:
        if not any(folder.iterdir()):
            folder.rmdir()
