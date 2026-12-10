"""``tribs rename-datasets``: rename existing datasets that still have a given name.

For bringing datasets made before a default name changed in line with the new one, such as the outlet hydrograph
output the adapter now names "Streamflow at Outlet" instead of "Qout File". Only datasets named exactly ``--from``
are renamed, so one that someone has renamed since is left alone. A description written from the old name
("Qout File for Run 1.") gets the new name too.
"""
import logging
import sys

from tethysapp.tribs.cli.cli_helpers import (
    add_dataset_filter_arguments, make_session, parse_dataset_type, print_error, print_header, print_info,
    print_success, print_warning, select_datasets
)

log = logging.getLogger(f'tethys.apps.{__name__}')


def add_rename_datasets_parser(subparsers):
    """Register the ``rename-datasets`` sub-command on the ``tribs`` CLI."""
    parser = subparsers.add_parser(
        'rename-datasets',
        help='Rename existing datasets that still have a given name, by type or id.',
        description='Rename the datasets named exactly --from to --to, along with a description that starts with '
        'the old name. At least one of --dataset-type or --dataset-id is required; --project-id narrows the '
        'selection further. Meant for datasets made before a default name changed, e.g. --dataset-type '
        'TRIBS_OUT_QOUT --from "Qout File" --to "Streamflow at Outlet".',
    )
    parser.add_argument(
        'primary_db',
        help='The url of the primary tRIBS database connection '
        '(e.g.: "postgresql://tethys_super:***@localhost:5435/tribs_primary_db").'
    )
    parser.add_argument('--from', dest='from_name', required=True, metavar='NAME', help='The name to replace.')
    parser.add_argument('--to', dest='to_name', required=True, metavar='NAME', help='The new name.')
    add_dataset_filter_arguments(parser, verb='renamed')
    parser.set_defaults(func=main)
    return parser


def renamed_description(description, from_name, to_name):
    """The description with the old name at its start replaced by the new one; any other description as it is."""
    if description and description.startswith(f'{from_name} for '):
        return to_name + description[len(from_name):]
    return description


def rename_datasets(arguments):
    """Commandline interface for renaming datasets.

    Returns:
        int: 0 when every selected dataset was renamed (or nothing was selected), 1 otherwise.
    """
    print_header('Renaming tRIBS datasets...')
    if not arguments.dataset_types and not arguments.dataset_ids:
        print_error('Refusing to rename datasets of every type: give at least one --dataset-type or --dataset-id.')
        return 1
    to_name = arguments.to_name.strip()
    if not to_name:
        print_error('The new name (--to) is empty.')
        return 1
    if to_name == arguments.from_name:
        print_error(f'The new name is the old one: "{to_name}".')
        return 1
    try:
        dataset_types = [parse_dataset_type(t) for t in arguments.dataset_types]
    except ValueError as e:
        print_error(str(e))
        return 1

    session = make_session(arguments.primary_db)
    try:
        datasets = select_datasets(
            session,
            dataset_types,
            arguments.dataset_ids,
            arguments.project_id,
            include=lambda dataset: dataset.name == arguments.from_name,
        )
        if not datasets:
            print_warning(f'No datasets named "{arguments.from_name}" match.')
            return 0
        print_info(f'{len(datasets)} dataset(s) to rename from "{arguments.from_name}" to "{to_name}":')
        for dataset in datasets:
            project = dataset.project.name if dataset.project is not None else '-'
            print(f'  {dataset.id}  {dataset.dataset_type:<28} (project: {project})')
        if arguments.dry_run:
            print_info('Dry run: nothing renamed.')
            return 0

        for dataset in datasets:
            dataset.name = to_name
            dataset.description = renamed_description(dataset.description, arguments.from_name, to_name)
        try:
            session.commit()
        except Exception as e:  # all or nothing: one commit for every dataset
            session.rollback()
            log.exception('Failed to rename datasets')
            print_error(f'Nothing was renamed; an error occurred: {e}')
            return 1
    finally:
        session.close()

    print_success(f'Successfully renamed {len(datasets)} dataset(s).')
    return 0


def main(arguments):
    """Entry point used by the ``tribs`` CLI: exit with the command's status code."""
    sys.exit(rename_datasets(arguments))
