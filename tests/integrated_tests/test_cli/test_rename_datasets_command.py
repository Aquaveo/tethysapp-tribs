"""Tests for ``tribs rename-datasets`` (tethysapp/tribs/cli/rename_datasets_command.py)."""
import argparse
from argparse import Namespace

import pytest

from tethysapp.tribs.cli import rename_datasets_command as cmd
from tribs_adapter.resources import Dataset

MISSING_ID = '00000000-0000-0000-0000-000000000000'
OLD = 'Qout File'
NEW = 'Streamflow at Outlet'


@pytest.fixture
def outlet_datasets(db_session, project):
    """Outlet output of two runs with the old default name, one renamed by hand, and a dataset of another type that
    happens to have the old name."""
    specs = {
        'run_1': (OLD, f'{OLD} for Run 1.', Dataset.DatasetTypes.TRIBS_OUT_QOUT),
        'run_2': (OLD, 'Outlet of the second run.', Dataset.DatasetTypes.TRIBS_OUT_QOUT),
        'renamed': ('My outlet', f'{OLD} for Run 3.', Dataset.DatasetTypes.TRIBS_OUT_QOUT),
        'other_type': (OLD, f'{OLD} for Run 1.', Dataset.DatasetTypes.TRIBS_OUT_MRF),
    }
    datasets = {}
    for key, (name, description, dataset_type) in specs.items():
        dataset = Dataset(name=name, description=description)
        dataset.project = project
        dataset.dataset_type = dataset_type
        db_session.add(dataset)
        datasets[key] = dataset
    db_session.commit()
    yield datasets
    db_session.expire_all()
    for dataset in datasets.values():
        db_session.delete(dataset)
    db_session.commit()


@pytest.fixture
def mock_session(session_maker, mocker):
    """Point the command at the test database, in a session of its own, which it closes."""
    mocker.patch.object(cmd, 'make_session', side_effect=lambda primary_db: session_maker())


def run(capsys, **options):
    defaults = dict(
        primary_db='postgresql://test',
        from_name=OLD,
        to_name=NEW,
        dataset_types=['TRIBS_OUT_QOUT'],
        dataset_ids=[],
        project_id=None,
        dry_run=False,
    )
    status = cmd.rename_datasets(Namespace(**{**defaults, **options}))
    return status, capsys.readouterr().out


def names(db_session, datasets):
    db_session.expire_all()
    return {key: (dataset.name, dataset.description) for key, dataset in datasets.items()}


def test_rename_datasets_is_registered_on_the_tribs_cli():
    parser = argparse.ArgumentParser()
    cmd.add_rename_datasets_parser(parser.add_subparsers())
    args = parser.parse_args(
        [
            'rename-datasets', 'postgresql://db', '--from', OLD, '--to', NEW, '--dataset-type', 'TRIBS_OUT_QOUT',
            '--project-id', 'p1', '--dry-run'
        ]
    )
    assert args.func is cmd.main
    assert (args.primary_db, args.from_name, args.to_name) == ('postgresql://db', OLD, NEW)
    assert args.dataset_types == ['TRIBS_OUT_QOUT'] and args.dataset_ids == []
    assert args.project_id == 'p1' and args.dry_run is True


def test_renames_the_datasets_of_a_type_that_still_have_the_old_name(
    db_session, outlet_datasets, mock_session, capsys
):
    status, out = run(capsys)
    assert status == 0
    assert f'2 dataset(s) to rename from "{OLD}" to "{NEW}":' in out
    assert 'Successfully renamed 2 dataset(s).' in out
    assert names(db_session, outlet_datasets) == {
        'run_1': (NEW, f'{NEW} for Run 1.'),
        'run_2': (NEW, 'Outlet of the second run.'),  # a description of its own is kept
        'renamed': ('My outlet', f'{OLD} for Run 3.'),  # renamed by hand: left alone
        'other_type': (OLD, f'{OLD} for Run 1.'),  # not of the type asked for
    }


def test_dry_run_and_filters_leave_datasets_alone(db_session, outlet_datasets, mock_session, capsys):
    before = names(db_session, outlet_datasets)
    status, out = run(capsys, dry_run=True)
    assert status == 0
    assert '2 dataset(s) to rename' in out and 'Dry run: nothing renamed.' in out

    for options in [dict(project_id=MISSING_ID), dict(dataset_types=[], dataset_ids=[MISSING_ID])]:
        status, out = run(capsys, **options)
        assert status == 0
        assert f'No datasets named "{OLD}" match.' in out
    assert names(db_session, outlet_datasets) == before


def test_renames_one_dataset_by_id(db_session, outlet_datasets, mock_session, capsys):
    status, _ = run(capsys, dataset_types=[], dataset_ids=[str(outlet_datasets['other_type'].id)])
    assert status == 0
    assert names(db_session, outlet_datasets)['other_type'] == (NEW, f'{NEW} for Run 1.')
    assert names(db_session, outlet_datasets)['run_1'] == (OLD, f'{OLD} for Run 1.')


@pytest.mark.parametrize(
    'options, message', [
        (dict(dataset_types=[]), 'Refusing to rename datasets of every type'),
        (dict(dataset_types=['bogus']), 'Unknown dataset type "bogus"'),
        (dict(to_name='  '), 'The new name (--to) is empty.'),
        (dict(to_name=OLD), f'The new name is the old one: "{OLD}".'),
    ]
)
def test_refuses_what_it_cannot_do(mock_session, capsys, options, message):
    status, out = run(capsys, **options)
    assert status == 1
    assert message in out
    assert cmd.make_session.call_count == 0


def test_renames_nothing_when_the_commit_fails(db_session, outlet_datasets, session_maker, mocker, capsys):
    def failing_session(primary_db):
        session = session_maker()
        mocker.patch.object(session, 'commit', side_effect=RuntimeError('boom'))
        return session

    mocker.patch.object(cmd, 'make_session', side_effect=failing_session)
    before = names(db_session, outlet_datasets)
    status, out = run(capsys)
    assert status == 1
    assert 'Nothing was renamed; an error occurred: boom' in out
    assert names(db_session, outlet_datasets) == before


def test_renamed_description():
    assert cmd.renamed_description(f'{OLD} for Run 1.', OLD, NEW) == f'{NEW} for Run 1.'
    assert cmd.renamed_description('Outlet of Run 1.', OLD, NEW) == 'Outlet of Run 1.'
    assert cmd.renamed_description(f'{OLD}s for Run 1.', OLD, NEW) == f'{OLD}s for Run 1.'
    assert cmd.renamed_description(None, OLD, NEW) is None
