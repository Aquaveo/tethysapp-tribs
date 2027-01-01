import asyncio
import datetime
import json
import logging
import uuid

from channels.consumer import AsyncConsumer
from channels.db import database_sync_to_async
from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine
from sqlalchemy.orm import sessionmaker
from tethys_sdk.routing import consumer

from .backend_actions import BackendActions
from .handlers import (
    DatasetBackendHandler, ProjectBackendHandler, RealizationBackendHandler, ScenarioBackendHandler,
    WorkflowBackendHandler
)
from .handlers.resource_backend_handler import UNEXPECTED_ERROR_MESSAGE
from tethysapp.tribs.app import Tribs as app
from tethysapp.tribs.project_access import user_can_access_project

from django.contrib.auth import get_user_model
from rest_framework_simplejwt.exceptions import TokenError
from rest_framework_simplejwt.tokens import AccessToken

log = logging.getLogger(__name__)


@database_sync_to_async
def _get_user_from_jwt(token_str):
    """Resolve the user from a JWT and return (user, exp).

    Returns (None, None) if the token is invalid/expired or the account is inactive.
    The exp (access-token expiry, unix seconds) is stored on the connection so the
    live socket can be closed once the token would have expired.
    """
    try:
        token = AccessToken(token_str)  # verifies signature and expiry
        user = get_user_model().objects.get(pk=token["user_id"])
    except (TokenError, KeyError, get_user_model().DoesNotExist):
        return None, None
    if not user.is_active:
        return None, None
    return user, token["exp"]


@database_sync_to_async
def _user_can_access_project(user, project_id, ws_path):
    """Websocket form of ``user_can_access_project``, on the app's persistent store database."""
    Session = app.get_persistent_store_database(app.DATABASE_NAME, as_sessionmaker=True)
    return user_can_access_project(Session, user, project_id, ws_path)


AUTH_TIMEOUT_SECONDS = 10


@consumer(name="project-editor-backend", url="project/{resource_id}/editor/")
class BackendConsumer(AsyncConsumer):
    channel_layer_alias = app.package

    async def websocket_connect(self, event):
        self.authenticated = False
        self.token_exp = None
        self.handlers = ()
        self.project_id = self.scope['url_route']['kwargs']['resource_id']
        await self.send({"type": "websocket.accept"})
        # Close the socket if the client never sends an AUTHENTICATE message
        self._auth_timeout_task = asyncio.create_task(self._auth_timeout())

    async def _auth_timeout(self):
        await asyncio.sleep(AUTH_TIMEOUT_SECONDS)
        if not self.authenticated:
            await self.send({"type": "websocket.close", "code": 4401})

    async def _cancel_auth_timeout(self):
        task = getattr(self, '_auth_timeout_task', None)
        if task and not task.done():
            task.cancel()

    async def _authenticate(self, token):
        user, self.token_exp = await _get_user_from_jwt(token)
        if user is None or not user.is_authenticated:
            await self.send({"type": "websocket.close", "code": 4401})
            return
        self.scope["user"] = user

        if not await _user_can_access_project(user, self.project_id, self.scope.get("path")):
            await self.send({"type": "websocket.close", "code": 4403})
            return

        db_url = await database_sync_to_async(
            app.get_persistent_store_database,
            thread_sensitive=True,
        )(app.DATABASE_NAME, as_url=True)
        # Specify the async driver for postgresql
        db_url = str(db_url).replace('postgresql', 'postgresql+asyncpg')
        self.engine = create_async_engine(db_url, connect_args={'ssl': False})
        self.sessionmaker = sessionmaker(self.engine, expire_on_commit=False, class_=AsyncSession)
        # Synchronous sessions for slow work that handlers run in worker threads (see run_in_worker). This is the
        # engine every caller in the app shares (see Tribs.get_persistent_store_database). It has no pool, so the
        # dispose() on disconnect closes nothing that another user of it holds.
        self.sync_engine = await database_sync_to_async(
            app.get_persistent_store_database,
            thread_sensitive=True,
        )(app.DATABASE_NAME)
        self.sync_sessionmaker = sessionmaker(bind=self.sync_engine)
        self.handlers = (
            DatasetBackendHandler(self),
            ProjectBackendHandler(self),
            RealizationBackendHandler(self),
            ScenarioBackendHandler(self),
            WorkflowBackendHandler(self),
        )
        # Join channel group
        self.group_name = f"project_editor_{self.project_id}"
        await self.channel_layer.group_add(self.group_name, self.channel_name)

        self.authenticated = True
        await self._cancel_auth_timeout()
        await self.send_action(BackendActions.AUTHENTICATED, {"authenticated": True})

    async def websocket_disconnect(self, close_code):
        await self._cancel_auth_timeout()
        if getattr(self, "engine", None):
            await self.engine.dispose()
        if getattr(self, "sync_engine", None):
            await asyncio.to_thread(self.sync_engine.dispose)
        if getattr(self, "group_name", None):
            await self.channel_layer.group_discard(self.group_name, self.channel_name)
        log.debug("-----------WebSocket Disconnected-----------")

    async def websocket_receive(self, event):
        # Enforce access-token expiry on the live connection. Once the token that
        # authenticated this socket has expired, close with 4401 so the client must
        # reconnect with a fresh token, which re-runs the connect-time auth checks.
        token_exp = getattr(self, "token_exp", None)
        if token_exp is not None and \
                datetime.datetime.now(datetime.timezone.utc).timestamp() >= token_exp:
            await self.send({"type": "websocket.close", "code": 4401})
            return
        try:
            if "text" in event:
                data = json.loads(event.get("text"))
                message_action = data.get("action", {})
                message_type = message_action.get("type")
                message_data = data.get("payload")

                if not self.authenticated:
                    token = message_data.get("token") if isinstance(message_data, dict) else None
                    if message_type != BackendActions.AUTHENTICATE or not token:
                        await self.send({"type": "websocket.close", "code": 4401})
                        return
                    await self._authenticate(token)
                    return

                # Re-authentication after the client refreshed its token: update the
                # expiry only; the engine, handlers and group are already set up.
                if message_type == BackendActions.AUTHENTICATE:
                    token = message_data.get("token") if isinstance(message_data, dict) else None
                    user, exp = await _get_user_from_jwt(token) if token else (None, None)
                    if user is None or user.pk != self.scope["user"].pk:
                        await self.send({"type": "websocket.close", "code": 4401})
                        return
                    if not await _user_can_access_project(user, self.project_id, self.scope.get("path")):
                        await self.send({"type": "websocket.close", "code": 4403})
                        return
                    self.token_exp = exp
                    return

                if not message_action or not message_type or not message_data:
                    msg = f"Malformed message received: {event.get('text', 'no text in message')}"
                    log.error(msg)
                    # A client bug: the raw frame is for the log, not the user
                    await self.send_error(UNEXPECTED_ERROR_MESSAGE, message_action, message_data)
                    return

                # Look up the handler for the message type and call the appropriate method
                handler_found = False
                for handler in self.handlers:
                    if message_type in handler.receiving_actions:
                        handler_found = True
                        await handler.receiving_actions[message_type](
                            event=event,
                            action=message_action,
                            data=message_data,
                        )
                        break

                if not handler_found:
                    msg = f'Unhandled message type received: "{message_type}"'
                    log.warning(msg)
                    await self.send_error(UNEXPECTED_ERROR_MESSAGE, message_action, message_data)

        except Exception:
            event_summary = (event if "bytes" not in event else f"BYTES: {len(event['bytes'])}")
            log.exception(f"An unexpected error occurred: {event_summary}")

    async def send_action(self, action: BackendActions, payload):
        message = {
            "type":
                "websocket.send",
            "text":
                json.dumps(
                    {
                        "action": {
                            "id": str(uuid.uuid4()),
                            "type": str(action),
                        },
                        "payload": payload
                    },
                    default=self._json_serializer
                ),
        }
        await self.send(message)

    async def send_acknowledge(self, msg: str, action: BackendActions, payload: dict, details: dict = None):
        """Send an acknowledge message to the frontend.

        Args:
            msg: The acknowledge message.
            action: The received action during which the error occurred.
            payload: The payload received with the received action.
            details: Additional details about the acknowledge message.
        """
        ack_dict = {
            'message': msg,
            'received': {
                'action': action,
                'payload': payload,
            },
            'details': details,
        }
        await self.send_action(BackendActions.MESSAGE_ACKNOWLEDGE, ack_dict)

    async def send_error(self, msg: str, action: dict, payload: dict, details: dict = None):
        """Send an error message to the frontend.

        Args:
            msg: The error message.
            action: The received action during which the error occurred.
            payload: The payload received with the received action.
            details: Additional details about the error message.
        """
        err_dict = {
            'message': msg,
            'received': {
                'action': action,
                'payload': payload,
            },
            'details': details,
        }
        await self.send_action(BackendActions.MESSAGE_ERROR, err_dict)

    @staticmethod
    def _json_serializer(obj):
        if isinstance(obj, uuid.UUID):
            return str(obj)
        elif isinstance(obj, (datetime.datetime, datetime.date)):
            return obj.isoformat()
