"""
********************************************************************************
* Name: __init__.py
* Author: glarsen
* Created On: January 11, 2024
* Copyright: (c) Aquaveo 2024
********************************************************************************
"""
import argparse
from tethysapp.tribs.cli.delete_datasets_command import add_delete_datasets_parser
from tethysapp.tribs.cli.init_command import init_tribs
from tethysapp.tribs.cli.migrate_command import add_migrate_parser
from tethysapp.tribs.cli.regenerate_viz_command import add_regenerate_viz_parser
from tethysapp.tribs.cli.rename_datasets_command import add_rename_datasets_parser


def tribs_command():
    """
    agwa commandline interface function.
    """
    # Create parsers
    parser = argparse.ArgumentParser()
    subparsers = parser.add_subparsers(title='Commands')

    # init command ----------------------------------------------------------------------------------------------------#
    init_parser = subparsers.add_parser('init', help="Initialize the tribs app.")
    init_parser.add_argument(
        'gsurl',
        help='GeoServer url to geoserver rest endpoint '
        '(e.g.: "http://admin:geoserver@localhost:8181/geoserver/rest/").'
    )
    init_parser.add_argument(
        'primary_db',
        help='The url of the primary tRIBS database connection '
        '(e.g.: "postgresql://tethys_super:***@localhost:5435/tribs_primary_db").'
    )
    init_parser.set_defaults(func=init_tribs)

    # regenerate-viz command ------------------------------------------------------------------------------------------#
    add_regenerate_viz_parser(subparsers)

    # delete-datasets command -----------------------------------------------------------------------------------------#
    add_delete_datasets_parser(subparsers)

    # rename-datasets command -----------------------------------------------------------------------------------------#
    add_rename_datasets_parser(subparsers)

    # migrate command -------------------------------------------------------------------------------------------------#
    add_migrate_parser(subparsers)

    # Parse commandline arguments and call command --------------------------------------------------------------------#
    args = parser.parse_args()
    args.func(args)
