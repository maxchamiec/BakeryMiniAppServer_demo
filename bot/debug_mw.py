"""
Debug Logger Middleware for aiogram bot.
Logs all incoming events without blocking handler matching.
"""

from aiogram import BaseMiddleware
from aiogram.types import Message, CallbackQuery, Update


class DebugLoggerMiddleware(BaseMiddleware):
    """Debug middleware that logs all events without blocking handlers."""

    async def __call__(self, handler, event, data):
        """Log event details and pass through to next handler."""
        try:
            if isinstance(event, Message):
                print(
                    f"[DEBUG] ct={event.content_type} "
                    f"text={getattr(event, 'text', None)!r} "
                    f"web_app_data={bool(getattr(event, 'web_app_data', None))} "
                    f"uid={event.from_user.id}"
                )
            elif isinstance(event, CallbackQuery):
                print(
                    f"[DEBUG] cq from={event.from_user.id} "
                    f"data={getattr(event, 'data', None)!r}"
                )
            else:
                # Handle Update objects and other event types
                user_id = "unknown"
                if hasattr(event, "from_user") and event.from_user:
                    user_id = event.from_user.id
                elif (
                    hasattr(event, "message")
                    and event.message
                    and event.message.from_user
                ):
                    user_id = event.message.from_user.id
                elif (
                    hasattr(event, "callback_query")
                    and event.callback_query
                    and event.callback_query.from_user
                ):
                    user_id = event.callback_query.from_user.id
                print(f"[DEBUG] {type(event).__name__}, user_id={user_id}")
        except Exception as e:
            print(f"[DEBUG] Error logging event: {e}")
        finally:
            # Always pass through to next handler
            return await handler(event, data)
