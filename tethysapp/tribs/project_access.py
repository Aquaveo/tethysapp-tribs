"""Decide whether a user may work in a project, for requests that don't go through atcore's resource views."""
import logging

log = logging.getLogger(__name__)


def user_can_access_project(session_maker, user, project_id, request_path):
    """Return True if ``user`` may view (and so edit) the project with id ``project_id``.

    The same check the HTTP views make (``AppUser.can_view``); organization users can edit any project they can view.
    Fails closed: any error while checking denies access.

    Args:
        session_maker: Makes sessions on the app's persistent store database.
        user: The authenticated Django user.
        project_id: The project's id.
        request_path: Path of the request being authorized; used to resolve the active app for permission checks.
    """
    from django.http import HttpRequest
    from tribs_adapter.app_users import TribsAppUser
    from tribs_adapter.resources import Project

    session = session_maker()
    try:
        username = TribsAppUser.STAFF_USERNAME if user.is_staff else user.username
        app_user = session.query(TribsAppUser).filter(TribsAppUser.username == username).one_or_none()
        if app_user is None:
            return False
        # A user disabled via the app's Modify User page has app_user.is_active=False
        # (Django's auth_user.is_active is left untouched), so check it here.
        if not app_user.is_active:
            return False
        project = session.query(Project).get(project_id)
        if project is None:
            return False
        # can_view only uses the request to resolve the active app for has_permission
        request = HttpRequest()
        request.user = user
        request.path = request_path
        return app_user.can_view(session, request, project)
    except Exception:
        log.exception("Project access check failed for '%s'", user.username)
        return False
    finally:
        session.close()
