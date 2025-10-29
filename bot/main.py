import asyncio
import logging
import json
import os
import re
import smtplib
import datetime
import time
import socket
import uuid
from types import SimpleNamespace
from typing import Any, Optional, Awaitable
from functools import partial
from email.mime.text import MIMEText
from email.mime.multipart import MIMEMultipart
from aiogram.exceptions import TelegramNetworkError

# Опционально: uvloop для скорости
try:
    import uvloop

    asyncio.set_event_loop_policy(uvloop.EventLoopPolicy())
    print("✅ uvloop enabled for better performance")
except ImportError:
    print("⚠️ uvloop not available, using default event loop")

from aiogram import Bot, Dispatcher, F, types
from aiogram.enums import ParseMode, ContentType
from aiogram.client.default import DefaultBotProperties
from aiogram.types import (
    Message,
    CallbackQuery,
    ReplyKeyboardRemove,
    ReplyKeyboardMarkup,
    KeyboardButton,
    InlineKeyboardMarkup,
    InlineKeyboardButton,
    WebAppInfo,
    InlineQueryResultArticle,
    InputTextMessageContent,
    Update,
)
from aiohttp import web, ClientSession, TCPConnector  # Импортируем web для TCPSite

from bot.api_server import setup_api_server  # ИЗМЕНЕНО: Абсолютный импорт
from bot.config import (
    BOT_TOKEN,
    BASE_WEBAPP_URL,
    ADMIN_CHAT_ID,
    ADMIN_EMAIL,
    config,
    ADMIN_CHAT_ID_01,
    ADMIN_EMAIL_01,
    ADMIN_EMAIL_PASSWORD_01,
)  # ИЗМЕНЕНО: Абсолютный импорт
from bot.keyboards import (
    generate_main_menu,
    # generate_inline_main_menu,  # CRITICAL: DO NOT DELETE - REQUIRED FOR INLINE BUTTONS FUNCTIONALITY
    generate_reply_main_menu,
    back_to_menu,
)
from bot.security_manager import (
    security_manager,
)  # ИЗМЕНЕНО: Добавлен импорт security manager
from bot.security_middleware import (
    security_middleware,
    fsm_context_middleware,
)  # ИЗМЕНЕНО: Добавлен импорт security middleware
from bot.debug_mw import DebugLoggerMiddleware


# Настраиваем логирование
logging.basicConfig(
    level=getattr(logging, config.LOG_LEVEL),
    format="%(asctime)s - %(name)s - %(levelname)s - %(message)s",
    handlers=[logging.StreamHandler()],  # Console output
)
logger = logging.getLogger(__name__)

# Отключить httpx логи для уменьшения шума
logging.getLogger("httpx").setLevel(logging.WARNING)


def is_embedded_api_enabled() -> bool:
    """Проверяет, нужно ли запускать встроенный aiohttp API сервер."""
    value = os.environ.get("EMBEDDED_API_ENABLED", "true")
    return value.strip().lower() not in {"0", "false", "no", "off", "disabled"}


async def safe_send_callback_message(
    callback: CallbackQuery,
    text: str,
    reply_markup=None,
    parse_mode=None,
    max_retries: int = 5,
) -> bool:
    """
    Безопасная отправка сообщения из callback query с retry логикой.

    Args:
        callback: Объект callback query
        text: Текст сообщения
        reply_markup: Клавиатура (опционально)
        parse_mode: Режим парсинга (HTML, Markdown и т.д.)
        max_retries: Максимальное количество попыток

    Returns:
        bool: True если сообщение отправлено успешно, False если все попытки неудачны
    """
    for attempt in range(max_retries):
        try:
            await callback.message.answer(
                text,
                reply_markup=reply_markup,
                parse_mode=parse_mode,
                read_timeout=60,  # Увеличиваем timeout до 60s
                write_timeout=60,
                connect_timeout=60,
            )
            if attempt > 0:
                logger.info(
                    f"✅ Callback сообщение отправлено успешно с попытки {attempt + 1}"
                )
            return True

        except TelegramNetworkError as e:
            logger.warning(
                f"⚠️ Telegram API timeout в callback (попытка {attempt + 1}/{max_retries}): {e}"
            )
            if attempt < max_retries - 1:
                # Прогрессивная задержка: 2s, 5s, 10s, 20s
                delay = min(2**attempt * 2, 20)
                logger.info(f"⏳ Ожидание {delay}s перед повторной попыткой...")
                await asyncio.sleep(delay)
            else:
                logger.error(
                    f"❌ Не удалось отправить callback сообщение после {max_retries} попыток"
                )
                return False

        except Exception as e:
            logger.error(f"❌ Неожиданная ошибка при отправке callback сообщения: {e}")
            return False

    return False


async def safe_send_message(
    message: Message,
    text: str,
    reply_markup=None,
    parse_mode=None,
    max_retries: int = 5,
    disable_web_page_preview: bool = False,
) -> bool:
    """
    Безопасная отправка сообщения с retry логикой для обработки Telegram API timeout.

    Args:
        message: Объект сообщения для ответа
        text: Текст сообщения
        reply_markup: Клавиатура (опционально)
        parse_mode: Режим парсинга (HTML, Markdown и т.д.)
        max_retries: Максимальное количество попыток
        disable_web_page_preview: Отключить превью ссылок

    Returns:
        bool: True если сообщение отправлено успешно, False если все попытки неудачны
    """
    # Подготовка параметров для отправки
    answer_params = {
        "text": text,
        "reply_markup": reply_markup,
        "parse_mode": parse_mode,
        "read_timeout": 60,
        "write_timeout": 60,
        "connect_timeout": 60,
    }
    
    # Добавляем параметр отключения превью, если нужно
    if disable_web_page_preview:
        answer_params["link_preview_options"] = {"is_disabled": True}
    
    for attempt in range(max_retries):
        try:
            await message.answer(**answer_params)
            if attempt > 0:
                logger.info(f"✅ Сообщение отправлено успешно с попытки {attempt + 1}")
            return True

        except TelegramNetworkError as e:
            logger.warning(
                f"⚠️ Telegram API timeout (попытка {attempt + 1}/{max_retries}): {e}"
            )
            if attempt < max_retries - 1:
                # Прогрессивная задержка: 2s, 5s, 10s, 20s
                delay = min(2**attempt * 2, 20)
                logger.info(f"⏳ Ожидание {delay}s перед повторной попыткой...")
                await asyncio.sleep(delay)
            else:
                logger.error(
                    f"❌ Не удалось отправить сообщение после {max_retries} попыток"
                )
                return False

        except Exception as e:
            logger.error(f"❌ Неожиданная ошибка при отправке сообщения: {e}")
            return False

    return False


# Инициализация бота и диспетчера
# Бот будет инициализирован в функции main() с IPv4 сессией
bot = None
dp = Dispatcher()

# ===============================
# ДИАГНОСТИЧЕСКИЙ ХЭНДЛЕР (НЕ БЛОКИРУЮЩИЙ)
# ===============================
# Должен быть самым первым, до всех middleware и фильтров
# Видит ВСЕ сообщения, включая web_app_data, до их обработки


# 0) DEBUG MIDDLEWARE (неблокирующий) — первым
dp.update.middleware(DebugLoggerMiddleware())

# 1) MIDDLEWARE — после debug, с байпасом для web_app_data
dp.message.middleware(security_middleware)
dp.callback_query.middleware(security_middleware)
dp.message.middleware(fsm_context_middleware)
dp.callback_query.middleware(fsm_context_middleware)


# 2) WEB APP DATA — первым среди бизнес-хэндлеров
@dp.message(F.web_app_data)
async def handle_web_app_data(message: Message):
    """Обработчик данных из Web App."""
    user_id = message.from_user.id
    web_app_data_raw = message.web_app_data.data

    try:
        data = json.loads(web_app_data_raw)
        action = data.get("action")

        if action == "update_cart":
            await _handle_update_cart(message, data, user_id)
        elif action == "checkout_order":
            await _handle_checkout_order(message, data, user_id)
        elif action == "critical_error_report":
            await _handle_critical_error_report(message, data, user_id)
        else:
            await message.answer(
                "Неизвестное действие из Web App.",
                reply_markup=generate_reply_main_menu(),
            )
            logger.warning(
                "Получено неизвестное действие из Web App для пользователя %s: %s",
                user_id,
                action,
            )

    except json.JSONDecodeError:
        logger.error(
            "Неверный формат JSON данных из Web App для пользователя %s: %s",
            user_id,
            web_app_data_raw,
        )
        await message.answer(
            "Ошибка обработки данных из Web App. Пожалуйста, попробуйте снова.",
            reply_markup=generate_main_menu(),
        )
    except Exception as e:
        logger.error(
            "Неизвестная ошибка при обработке данных из Web App для пользователя %s: %s",
            user_id,
            e,
        )
        await message.answer(
            "Произошла ошибка при оформлении заказа. Пожалуйста, попробуйте позже или свяжитесь с нами.",
            reply_markup=generate_main_menu(),
        )


@dp.update()
async def handle_raw_update(update: Update):
    """Обрабатывает сырые апдейты, включая web_app_query для inline WebApp."""

    # Проверяем есть ли web_app_query в сыром апдейте
    if hasattr(update, "model_dump"):
        # Для aiogram 3.x
        raw_data = update.model_dump()
    else:
        # Fallback для других версий
        raw_data = getattr(update, "_raw", {}) or {}

    web_app_query_data = raw_data.get("web_app_query")
    if not web_app_query_data:
        return  # Не наш апдейт, пропускаем

    logger.info("Получен web_app_query в сыром апдейте: %s", web_app_query_data)

    # Извлекаем данные из web_app_query
    user_data = web_app_query_data.get("from", {})
    user_id = user_data.get("id")
    query_id = web_app_query_data.get("id", "")
    web_app_data_raw = web_app_query_data.get("query", "")

    if not user_id or not web_app_data_raw:
        logger.warning(
            "Неполные данные в web_app_query: user_id=%s, data=%s",
            user_id,
            web_app_data_raw[:100],
        )
        return

    logger.info(
        "Обработка inline WebApp от пользователя %s: %s",
        user_id,
        web_app_data_raw[:200],
    )

    # Создаем адаптер для обработки
    message_like = InlineWebAppMessageAdapter(
        bot,
        {
            "id": query_id,
            "from_user": type("User", (), {"id": user_id})(),
            "query": web_app_data_raw,
        },
    )

    try:
        data = json.loads(web_app_data_raw)
        action = data.get("action")

        if action == "update_cart":
            await _handle_update_cart(message_like, data, user_id)
        elif action == "checkout_order":
            logger.info("Обработка заказа (inline) от пользователя %s", user_id)
            await _handle_checkout_order(message_like, data, user_id)
        elif action == "critical_error_report":
            await _handle_critical_error_report(message_like, data, user_id)
        else:
            await message_like.answer(
                "Неизвестное действие из Web App.",
                reply_markup=generate_reply_main_menu(),
            )
            logger.warning(
                "Получено неизвестное действие из Web App (inline) для пользователя %s: %s",
                user_id,
                action,
            )

    except json.JSONDecodeError:
        logger.error(
            "Неверный формат JSON данных из Web App (inline) для пользователя %s: %s",
            user_id,
            web_app_data_raw,
        )
        await message_like.answer(
            "Ошибка обработки данных из Web App. Пожалуйста, попробуйте снова.",
            reply_markup=generate_main_menu(),
        )
    except Exception as e:
        logger.error(
            "Неизвестная ошибка при обработке данных из Web App (inline) для пользователя %s: %s",
            user_id,
            e,
        )
        await message_like.answer(
            "Произошла внутренняя ошибка. Пожалуйста, попробуйте позже.",
            reply_markup=generate_main_menu(),
        )
    finally:
        await message_like.finalize()


# Constants and file paths
BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PRODUCTS_DATA_FILE = os.path.join(BASE_DIR, "data", "products_scraped.json")
ORDER_COUNTER_FILE = os.path.join(
    BASE_DIR, "data", "order_counter.json"
)  # Path to order counter file


# Global variables
products_data = {}
order_counter = 0
last_reset_month = 0
last_reset_at = datetime.datetime.min
shutdown_requested = False
# Create Lock for safe file operations with order counter
order_counter_lock = asyncio.Lock()


def _compute_reset_anchor(stored_month: int, *, reference: datetime.datetime) -> datetime.datetime:
    """Return the datetime representing the first day of the stored month."""
    try:
        month = int(stored_month)
    except (TypeError, ValueError):
        month = reference.month

    if not 1 <= month <= 12:
        month = reference.month

    year = reference.year
    if month > reference.month:
        year -= 1

    return datetime.datetime(year, month, 1)


def _normalize_reset_metadata(*, reference: datetime.datetime) -> None:
    """Ensure the in-memory counter metadata is consistent before use."""

    global last_reset_month, last_reset_at, order_counter

    try:
        last_reset_month = int(last_reset_month)
    except (TypeError, ValueError):
        last_reset_month = reference.month

    if not 1 <= last_reset_month <= 12:
        last_reset_month = reference.month

    if not isinstance(order_counter, int) or order_counter < 0:
        try:
            order_counter = int(order_counter)
        except (TypeError, ValueError):
            order_counter = 0
        else:
            if order_counter < 0:
                order_counter = 0

    reset_anchor = _compute_reset_anchor(last_reset_month, reference=reference)

    if isinstance(last_reset_at, datetime.datetime):
        if last_reset_at.tzinfo is not None:
            # Store time without timezone for correct comparison
            last_reset_at = last_reset_at.astimezone(datetime.timezone.utc).replace(
                tzinfo=None
            )
    elif isinstance(last_reset_at, str):
        try:
            last_reset_at = datetime.datetime.fromisoformat(last_reset_at)
        except ValueError:
            last_reset_at = reset_anchor
    else:
        last_reset_at = reset_anchor

    if last_reset_at < reset_anchor:
        last_reset_at = reset_anchor

# Limit on number of background email tasks
MAX_ACTIVE_EMAIL_TASKS = 5
active_email_tasks = set()


def _log_async_task_completion(task: asyncio.Task, description: str) -> None:
    """Log exceptions from background tasks to avoid silent failures."""
    try:
        task.result()
        logger.info(f"✅ Task completed: {description}")
    except asyncio.CancelledError:
        logger.warning(f"⚠️ Task cancelled: {description}")
    except Exception as exc:
        logger.error(f"❌ Task failed: {description}: {exc}")


def _create_logged_task(awaitable: Awaitable[Any], *, description: str) -> Optional[asyncio.Task]:
    """Create an asyncio task and attach exception logging."""
    task = asyncio.create_task(awaitable)
    task.add_done_callback(partial(_log_async_task_completion, description=description))
    return task


def _create_logged_task_with_limit(awaitable: Awaitable[Any], *, description: str) -> Optional[asyncio.Task]:
    """Create an asyncio task with limit on active email tasks."""
    # Проверяем количество активных email задач
    if len(active_email_tasks) >= MAX_ACTIVE_EMAIL_TASKS:
        logger.warning(f"Too many active email tasks ({len(active_email_tasks)}), skipping {description}")
        return None
    
    task = asyncio.create_task(awaitable)
    active_email_tasks.add(task)
    
    def cleanup_task(finished_task):
        active_email_tasks.discard(finished_task)
        _log_async_task_completion(finished_task, description)
    
    task.add_done_callback(cleanup_task)
    return task


# Словари для маппинга
CATEGORY_MAP = {
    "🥨 Выпечка": "category_bakery",
    "🥐 Круассаны": "category_croissants",
    "🍞 Ремесленный хлеб": "category_artisan_bread",
    "🍰 Десерты": "category_desserts",
}

DELIVERY_MAP = {"courier": "Доставка курьером", "pickup": "Самовывоз"}


# Dictionary for storing user carts
user_carts = {}  # user_id: {product_id: quantity, ...}


# Functions for loading data
async def load_products_data():
    """Load products data from JSON file."""
    global products_data
    if os.path.exists(PRODUCTS_DATA_FILE):
        try:
            # Use asyncio.to_thread for non-blocking file reading
            def _read_products_file():
                with open(PRODUCTS_DATA_FILE, "r", encoding="utf-8") as f:
                    return json.load(f)
            
            products_data = await asyncio.to_thread(_read_products_file)
        except json.JSONDecodeError as e:
            logger.error(f"Error reading JSON file '{PRODUCTS_DATA_FILE}': {e}")
            products_data = {}  # Reset data if file is corrupted
        except Exception as e:
            logger.error(f"Unknown error loading products data: {e}")
            products_data = {}
    else:
        logger.warning(
            f"File '{PRODUCTS_DATA_FILE}' not found. "
            f"Bot won't be able to serve product data."
        )
        products_data = {}


# New function for loading order counter from file
async def load_order_counter():
    """Load order counter from file."""
    global order_counter, last_reset_month, last_reset_at
    now = datetime.datetime.now()
    async with order_counter_lock:
        if os.path.exists(ORDER_COUNTER_FILE):
            try:
                # Use asyncio.to_thread for non-blocking file reading
                def _read_counter_file():
                    with open(ORDER_COUNTER_FILE, "r", encoding="utf-8") as f:
                        return f.read().strip()
                
                content = await asyncio.to_thread(_read_counter_file)
                
                if not content:  # Check if file is empty
                    logger.warning(
                        f"Order counter file {ORDER_COUNTER_FILE} is empty. "
                        f"Creating new file with initial values."
                    )
                    order_counter = 0
                    last_reset_month = now.month
                    last_reset_at = datetime.datetime(now.year, now.month, 1)
                    # Create new file with proper structure
                    await save_order_counter(
                        {
                            "counter": order_counter,
                            "month": last_reset_month,
                            "last_reset_month": last_reset_month,
                            "last_reset_at": last_reset_at.isoformat(),
                        }
                    )
                else:
                    data = json.loads(content)
                    order_counter = data.get("counter", 0)
                    month_from_file = data.get("month", data.get("last_reset_month"))
                    if month_from_file is None:
                        month_from_file = now.month

                    try:
                        last_reset_month = int(month_from_file)
                    except (TypeError, ValueError):
                        last_reset_month = now.month

                    if not 1 <= last_reset_month <= 12:
                        last_reset_month = now.month

                    reset_at_raw = data.get("last_reset_at")
                    if reset_at_raw:
                        try:
                            last_reset_at = datetime.datetime.fromisoformat(reset_at_raw)
                        except ValueError:
                            logger.warning(
                                "Invalid last_reset_at format in order counter file. "
                                "Using first day of month."
                            )
                            last_reset_at = _compute_reset_anchor(
                                last_reset_month, reference=now
                            )
                    else:
                        last_reset_at = _compute_reset_anchor(
                            last_reset_month, reference=now
                        )

                    # Check if month in file differs from current month
                    current_month = now.month
                    if last_reset_month != current_month:
                        logger.info(
                            f"Month in file ({last_reset_month}) differs from current ({current_month}). "
                            f"Counter will be reset on first order in new month."
                        )
                        # Do NOT reset counter here - only during order generation
                        # last_reset_month remains old until first order
                        # This allows preserving the last counter from previous month

            except (json.JSONDecodeError, FileNotFoundError) as e:
                logger.warning(
                    f"Order counter file not found or corrupted: {e}. "
                    f"Starting from 0."
                )
                order_counter = 0
                last_reset_month = now.month
                last_reset_at = datetime.datetime(now.year, now.month, 1)
                # Create new file with proper structure
                await save_order_counter(
                    {
                        "counter": order_counter,
                        "month": last_reset_month,
                        "last_reset_month": last_reset_month,
                        "last_reset_at": last_reset_at.isoformat(),
                    }
                )
            except Exception as e:
                logger.error(f"Unknown error loading order counter: {e}")
                order_counter = 0
                last_reset_month = now.month
                last_reset_at = datetime.datetime(now.year, now.month, 1)
                # Create new file with proper structure
                await save_order_counter(
                    {
                        "counter": order_counter,
                        "month": last_reset_month,
                        "last_reset_month": last_reset_month,
                        "last_reset_at": last_reset_at.isoformat(),
                    }
                )
        else:
            logger.warning(
                f"Order counter file {ORDER_COUNTER_FILE} not found. Creating new one."
            )
            order_counter = 0
            last_reset_month = now.month
            last_reset_at = datetime.datetime(now.year, now.month, 1)
            # Create new file with proper structure
            await save_order_counter(
                {
                    "counter": order_counter,
                    "month": last_reset_month,
                    "last_reset_month": last_reset_month,
                    "last_reset_at": last_reset_at.isoformat(),
                }
            )

    return {
        "counter": order_counter,
        "last_reset_month": last_reset_month,
        "last_reset_at": last_reset_at,
    }


# New function for saving order counter to file
def _save_order_counter_sync(counter_data):
    """Synchronous function for saving order counter to file."""
    try:
        # Create directory if it doesn't exist
        os.makedirs(os.path.dirname(ORDER_COUNTER_FILE), exist_ok=True)
        
        with open(ORDER_COUNTER_FILE, "w", encoding="utf-8") as f:
            json.dump(counter_data, f, ensure_ascii=False, indent=4)
        logger.info(f"Order counter successfully saved: {counter_data}")
    except Exception as e:
        logger.error(f"Error saving order counter: {e}")
        raise  # Re-raise error so calling code can handle it


async def save_order_counter(counter_data):
    """Save order counter to file in background."""
    try:
        # Run save operation in background to avoid blocking main thread
        asyncio.create_task(asyncio.to_thread(_save_order_counter_sync, counter_data))
    except Exception as e:
        logger.error(f"Error starting order counter save operation: {e}")


# Modified: generate_order_number function is now fast without blocking
async def generate_order_number():
    """
    Generate unique order number, saving counter to file.
    Optimized: doesn't block main thread, saves counter in background.
    Counter resets only on first day of month at 00:00.
    """
    global order_counter, last_reset_month, last_reset_at

    try:
        now = datetime.datetime.now()
        current_month = now.month
        current_reset_point = datetime.datetime(now.year, now.month, 1)

        if last_reset_month == 0 or last_reset_at == datetime.datetime.min:
            loaded_state = await load_order_counter()
            if loaded_state:
                order_counter = int(loaded_state.get("counter", order_counter) or 0)
                last_reset_month = loaded_state.get("last_reset_month", last_reset_month)
                last_reset_at = loaded_state.get("last_reset_at", last_reset_at)

        _normalize_reset_metadata(reference=now)

        async with order_counter_lock:
            if last_reset_month != current_month or last_reset_at < current_reset_point:
                order_counter = 0
                last_reset_month = current_month
                last_reset_at = current_reset_point

            order_counter += 1
            counter_to_save = order_counter
            month_to_save = last_reset_month
            reset_at_to_save = last_reset_at

        # Format date and counter
        day = now.strftime("%d")
        month = now.strftime("%m")
        year = now.strftime("%y")

        # Format counter to three digits
        order_sequence = str(counter_to_save).zfill(3)
        order_number = f"#{day}{month}{year}/{order_sequence}"

        # Save counter in background (don't block return of order number)
        await save_order_counter(
            {
                "counter": counter_to_save,
                "month": month_to_save,
                "last_reset_month": month_to_save,
                "last_reset_at": reset_at_to_save.isoformat(),
            }
        )

        return order_number

    except Exception as e:
        logger.error(f"Critical error generating order number: {e}")
        # Return order number with timestamp as fallback
        fallback_number = f"#ERROR_{int(time.time())}"
        logger.warning(f"Using fallback order number: {fallback_number}")
        return fallback_number


# Utilities for formatting
def format_phone_telegram(phone: str) -> str:
    """
    Convert Belarusian phone number to format +37544746-01-99 for Telegram.
    If number is not Belarusian (doesn't start with 375), returns as entered.
    """
    digits = re.sub(r"\D", "", phone)

    if digits.startswith("375") and len(digits) == 12:
        return (
            f"+{digits[0:3]}{digits[3:5]}{digits[5:8]}-{digits[8:10]}-{digits[10:12]}"
        )
    return phone


# Функции для работы с корзиной
def get_user_cart(user_id: int) -> dict:
    """Получает корзину пользователя."""
    return user_carts.setdefault(user_id, {})


def update_cart_item_quantity(user_id: int, product_id: str, quantity: int):
    """Обновляет количество товаров в корзине."""
    cart = get_user_cart(user_id)
    if quantity <= 0:
        if product_id in cart:
            del cart[product_id]
    else:
        cart[product_id] = quantity


def clear_user_cart(user_id: int):
    """Очищает корзину пользователя."""
    if user_id in user_carts:
        del user_carts[user_id]


# ЗАГЛУШКА: Функция для очистки сообщений корзины (если она нужна)
# Если у тебя есть конкретная реализация этой функции, замени ее.
async def clear_user_cart_messages(chat_id: int):
    """Очищает сообщения корзины (заглушка)."""
    # Здесь может быть логика удаления предыдущих сообщений корбины
    pass


# ИЗМЕНЕНИЕ: Синхронная функция для отправки email (будет вызвана в отдельном потоке)
def _send_email_sync(
    recipient_email: str, subject: str, body: str, sender_name: str = "Пекарня Дражина", sender_email: str = None, sender_password: str = None
):
    """Отправляет email уведомление (синхронная версия для запуска в отдельном потоке)."""
    try:
        # Используем переданные email и пароль или дефолтные из конфига
        from_email = sender_email if sender_email else ADMIN_EMAIL
        from_password = sender_password if sender_password else config.ADMIN_EMAIL_PASSWORD
        
        msg = MIMEMultipart("alternative")
        msg["Subject"] = subject
        msg["From"] = f"{sender_name} <{from_email}>"
        msg["To"] = recipient_email

        msg.attach(MIMEText(body, "html", "utf-8"))

        with smtplib.SMTP(config.SMTP_SERVER, config.SMTP_PORT) as server:
            if config.SMTP_USE_TLS:
                server.starttls()
            server.login(from_email, from_password)
            server.send_message(msg)

        return True
    except Exception as e:
        logger.error(f"Ошибка при отправке email на {recipient_email}: {e}")
        return False


async def send_email_notification(
    recipient_email: str, subject: str, body: str, sender_name: str = "Пекарня Дражина", sender_email: str = None, sender_password: str = None
):
    """Отправляет email уведомление в отдельном потоке (не блокирует event loop)."""
    if not config.ENABLE_EMAIL_NOTIFICATIONS:
        return

    try:
        # Запускаем отправку email в отдельном потоке, чтобы не блокировать event loop
        success = await asyncio.to_thread(
            _send_email_sync, recipient_email, subject, body, sender_name, sender_email, sender_password
        )

        if success:
            # Log security event
            security_manager._log_security_event(
                "email_sent", {"recipient": recipient_email, "subject": subject}
            )
        else:
            logger.warning(f"Failed to send email to {recipient_email}")

    except smtplib.SMTPAuthenticationError as e:
        logger.error(f"Ошибка аутентификации SMTP: {e}")
        logger.error("Убедитесь, что ADMIN_EMAIL_PASSWORD установлен правильно")
        logger.error("Для Gmail используйте App Password, а не обычный пароль")

        # Log security event
        security_manager._log_security_event(
            "email_auth_failure", {"recipient": recipient_email, "error": str(e)}
        )

    except smtplib.SMTPException as e:
        logger.error(f"Ошибка SMTP при отправке email: {e}")

        # Log security event
        security_manager._log_security_event(
            "email_smtp_error", {"recipient": recipient_email, "error": str(e)}
        )

    except Exception as e:
        logger.error(f"Неизвестная ошибка при отправке email на {recipient_email}: {e}")

        # Log security event
        security_manager._log_security_event(
            "email_error",
            {
                "recipient": recipient_email,
                "error": str(e),
                "error_type": type(e).__name__,
            },
        )


# ===============================
# Helper builders (presentation-only, no logic changes)
# ===============================


def cart_item_count(user_id: int) -> int:
    """Calculate total number of items in the user's cart."""
    return sum(get_user_cart(user_id).values())


def build_about_message() -> str:
    """Static HTML for the About section."""
    return (
        "<b>О пекарне Дражина</b>\n\n"
        "Наша пекарня — это место, где традиции встречаются с современными технологиями. "
        "Мы готовим хлеб и выпечку по классическим рецептам, используя только натуральные ингредиенты.\n\n"
        "👨‍🍳 Ремесленный подход\n"
        "🧺 Свежайшие продукты\n"
        "❤️ Любовь к своему делу\n\n"
        "Подробнее: https://drazhin.by/o-pekarne"
    )


def build_addresses_message() -> str:
    """Static HTML for the Addresses section."""
    return (
        "<b>📍 Наши магазины</b>\n\n"
        "🏠 <b>ул. Мстиславца, 8</b>\n"
        "в Маяк Минска, вход со двора\n"
        "🔗 <a href='https://maps.app.goo.gl/bKcMpqMHLwz6h3TX7'>Google</a> | "
        "<a href='https://yandex.com/maps/-/CHTIIYme'>Yandex</a>\n\n"
        '🏬 <b>ТЦ "Green City"</b>\n'
        "ул. Притыцкого, 156, напротив Грин Сити\n"
        "🔗 <a href='https://maps.app.goo.gl/5oDagDvDidFYfm2X7'>Google</a> | "
        "<a href='https://yandex.com/maps/-/CHTIEUl9'>Yandex</a>\n\n"
        '🏬 <b>ТЦ "Замок"</b>\n'
        "пр‑т Победителей, 65, 1 этаж возле «Ив Роше»\n"
        "🔗 <a href='https://maps.app.goo.gl/qzEXBGMsrWdS8LQT6'>Google</a> | "
        "<a href='https://yandex.com/maps/-/CHTIEJ3Z'>Yandex</a>\n\n"
        "🏠 <b>ул. Л. Беды, 26</b>\n"
        "вход в WINE&SPIRITS\n"
        "🔗 <a href='https://maps.app.goo.gl/oXs1TJdSs9pgQE9SA'>Google</a> | "
        "<a href='https://yandex.com/maps/-/CHTIEXnX'>Yandex</a>\n\n"
        "🏠 <b>ул. Лученка, 1</b>\n"
        "в ЖК «Минск Мир»\n"
        "🔗 <a href='https://maps.app.goo.gl/TmUrt73oDBWLXbK97'>Google</a> | "
        "<a href='https://yandex.com/maps/-/CHt1eOjv'>Yandex</a>\n\n"
        "🏠 <b>ул. Авиационная, 8</b>\n"
        "Копище, Новая Боровая\n"
        "🔗 <a href='https://maps.app.goo.gl/myWiaKVe5iN8su96A'>Google</a> | "
        "<a href='https://yandex.com/maps/-/CHTIIDl~'>Yandex</a>\n\n"
        "🏠 <b>ул. Нововиленская, 45</b>\n"
        "г. Минск\n"
        "🔗 <a href='https://maps.app.goo.gl/XZpmmiSFnWdpiNsWA'>Google</a> | "
        "<a href='https://yandex.com/maps/-/CHt1iZ6v'>Yandex</a>\n\n"
        "🏠 <b>ул. Морской риф 1/4</b>\n"
        "а/г Ратомка, ЖК «Пирс»\n"
        "🔗 <a href='https://maps.app.goo.gl/ig3KWvXrmczHP93u5'>Google</a> | "
        "<a href='https://yandex.com/maps/-/CHTIMRKA'>Yandex</a>\n\n"
        "🏠 <b>г. Заславль, ул. Вокзальная, 11</b>\n"
        "у ж/д станции «Беларусь»\n"
        "🔗 <a href='https://maps.app.goo.gl/YAwtb8zFt3h3TjiPA'>Google</a> | "
        "<a href='https://yandex.com/maps/-/CHTIMOpa'>Yandex</a>\n\n"
        "<b>📞 Наши контакты:</b>\n"
        " +375 (29) 117‑25‑77\n"
        "📧 info@drazhin.by\n"
        "<a href='https://drazhin.by/kontakty'>Подробнее на сайте</a>"
    )


def build_delivery_message() -> str:
    """Static HTML for the Delivery section."""
    return (
        "<b>Условия доставки</b>\n\n"
        "✅ Бесплатная доставка.\n"
        "❗️Минимальная сумма заказа для осуществления доставки — <b>70 рублей</b>.\n"
        "❗️❗️ Минимальная сумма заказа для доставки в праздничные и предпраздничные дни — <b>200 рублей</b>.\n\n"
        "<b>🕒 Время доставки</b>\n"
        "Мы доставляем заказы ежедневно с <b>12:30 до 17:00</b>.\n"
        "<b>День в день</b>. Доставим товары день в день при оформлении заказа <b>до 11:00</b>.\n"
        "<b>На завтра</b>. Заказы, оформленные <b>после 11:00</b>, доставляются на следующий день.\n"
        "<b>🗺 Зона доставки</b>\n\n"
        '<a href="https://yandex.com/maps/157/minsk/?from=mapframe&ll=27.513432%2C53.935659&mode=usermaps&source=mapframe&um=constructor%3Acaf348232a3eb659f0e8355c6c34c51b8307a553b53ad5723ecfdb4ff43ad6da&utm_source=mapframe&z=10.6">📍 Посмотреть карту зоны доставки</a>\n\n'
        "<b>📞 Контакты для уточнений</b>\n"
        "Телефон: +375 (29) 117‑25‑77\n"
        "📧 info@drazhin.by\n"
        "<a href='https://drazhin.by/kontakty'>Подробнее на сайте</a>"
    )


# ===============================
# CRITICAL: DO NOT DELETE - REQUIRED FOR INLINE BUTTONS FUNCTIONALITY
# These callback handlers are essential for inline keyboard functionality and must be preserved during refactoring
# ===============================
# Inline keyboard callback handlers
# ===============================

# @dp.callback_query(F.data == "info:about")
# async def cb_about(callback: CallbackQuery):
#     try:
#         await callback.answer("ℹ️ О нас", show_alert=False)
#     except Exception as e:
#         logger.warning(f"Failed to answer about callback: {e}")
#
#     text = build_about_message()
#     success = await safe_send_callback_message(
#         callback,
#         text,
#         parse_mode=ParseMode.HTML,
#         reply_markup=generate_inline_main_menu()
#     )
#     if not success:
#         logger.error(f"❌ Не удалось отправить callback сообщение 'О нас' пользователю {callback.from_user.id}")


# @dp.callback_query(F.data == "info:addresses")
# async def cb_addresses(callback: CallbackQuery):
#     try:
#         await callback.answer("📍 Адреса отправлены", show_alert=False)
#     except Exception as e:
#         logger.warning(f"Failed to answer callback: {e}")

#     text = build_addresses_message()
#     success = await safe_send_callback_message(
#         callback,
#         text,
#         parse_mode=ParseMode.HTML,
#         reply_markup=generate_inline_main_menu()
#     )
#     if not success:
#         logger.error(f"❌ Не удалось отправить callback сообщение 'Адреса' пользователю {callback.from_user.id}")


# @dp.callback_query(F.data == "info:delivery")
# async def cb_delivery(callback: CallbackQuery):
#     try:
#         await callback.answer("🚚 Условия доставки", show_alert=False)
#     except Exception as e:
#         logger.warning(f"Failed to answer delivery callback: {e}")
#
#     text = build_delivery_message()
#     success = await safe_send_callback_message(
#         callback,
#         text,
#         parse_mode=ParseMode.HTML,
#         reply_markup=generate_inline_main_menu()
#     )
#     if not success:
#         logger.error(f"❌ Не удалось отправить callback сообщение 'Доставка' пользователю {callback.from_user.id}")


# ===============================
# Хендлеры команд и сообщений
# ===============================


@dp.message(F.text == "/start")
async def command_start_handler(message: Message) -> None:
    """Обработчик команды /start."""
    cart_count = cart_item_count(message.from_user.id)

    # Используем безопасную отправку сообщений с retry логикой
    success1 = await safe_send_message(
        message,
        "Привет! Я бот-помощник пекарни Дражина. Используй клавиатуру снизу, "
        "чтобы выбрать категорию или узнать информацию о нас.",
        reply_markup=generate_reply_main_menu(),
    )

    # CRITICAL: DO NOT DELETE - REQUIRED FOR INLINE BUTTONS FUNCTIONALITY
    # success2 = await safe_send_message(
    #     message,
    #     "Главное меню:",
    #     reply_markup=generate_inline_main_menu()
    # )

    if not success1:
        logger.error(
            f"❌ Не удалось отправить сообщения команды /start пользователю {message.from_user.id}"
        )


@dp.message(F.text == "/menu")
async def command_menu_handler(message: Message) -> None:
    """Обработчик команды /menu."""
    cart_count = cart_item_count(message.from_user.id)

    # Используем безопасную отправку сообщений с retry логикой
    success1 = await safe_send_message(
        message,
        "🍞 Главное меню пекарни Дражина:",
        reply_markup=generate_reply_main_menu(),
    )

    # CRITICAL: DO NOT DELETE - REQUIRED FOR INLINE BUTTONS FUNCTIONALITY
    # success2 = await safe_send_message(
    #     message,
    #     "Inline-кнопки под сообщением для быстрого перехода:",
    #     reply_markup=generate_inline_main_menu()
    # )

    if not success1:
        logger.error(
            f"❌ Не удалось отправить сообщения команды /menu пользователю {message.from_user.id}"
        )


@dp.message(F.text == "О нас")
async def about_us(message: Message):
    """Обработчик кнопки 'О нас'."""
    await clear_user_cart_messages(
        message.chat.id
    )  # Очищаем корзину, если пользователь переходит в другой раздел
    text = build_about_message()
    # CRITICAL: DO NOT DELETE - REQUIRED FOR INLINE BUTTONS FUNCTIONALITY
    # success = await safe_send_message(
    #     message,
    #     text,
    #     reply_markup=generate_inline_main_menu(),
    #     parse_mode=ParseMode.HTML
    # )

    # Use reply keyboard instead
    success = await safe_send_message(
        message,
        text,
        reply_markup=generate_reply_main_menu(),
        parse_mode=ParseMode.HTML,
    )
    if not success:
        logger.error(
            f"❌ Не удалось отправить сообщение 'О нас' пользователю {message.from_user.id}"
        )


@dp.message(F.text == "Наши адреса")
async def show_addresses(message: Message):
    """Обработчик кнопки 'Наши адреса'."""
    await clear_user_cart_messages(
        message.chat.id
    )  # Очищаем корзину, если пользователь переходит в другой раздел
    text = build_addresses_message()
    # CRITICAL: DO NOT DELETE - REQUIRED FOR INLINE BUTTONS FUNCTIONALITY
    # success = await safe_send_message(
    #     message,
    #     text,
    #     reply_markup=generate_inline_main_menu(),
    #     parse_mode=ParseMode.HTML
    # )

    # Use reply keyboard instead
    success = await safe_send_message(
        message,
        text,
        reply_markup=generate_reply_main_menu(),
        parse_mode=ParseMode.HTML,
        disable_web_page_preview=True,  # Отключаем превью ссылок
    )
    if not success:
        logger.error(
            f"❌ Не удалось отправить сообщение 'Наши адреса' пользователю {message.from_user.id}"
        )


@dp.message(F.text == "О доставке")
async def delivery_info(message: Message):
    """Обработчик кнопки 'О доставке'."""
    await clear_user_cart_messages(
        message.chat.id
    )  # Очищаем корзину, если пользователь переходит в другой раздел
    text = build_delivery_message()
    await message.answer(
        text,
        reply_markup=generate_main_menu(),
#        disable_web_page_preview=True,
        parse_mode=ParseMode.HTML,
    )


class InlineWebAppMessageAdapter:
    """Адаптер, позволяющий обрабатывать inline WebApp как Message."""

    def __init__(self, bot_instance: Bot, query_data: Any):
        self._bot = bot_instance
        self._query_data = query_data
        self.from_user = getattr(query_data, "from_user", None) or query_data.get(
            "from_user"
        )
        self.chat = None
        payload = (
            getattr(query_data, "query", None) or query_data.get("query", "") or ""
        )
        self.web_app_data = SimpleNamespace(data=payload)
        self._ack_text: Optional[str] = None
        self._finalized = False

    @property
    def user_id(self) -> Optional[int]:
        if self.from_user is None:
            return None
        return getattr(self.from_user, "id", None)

    async def answer(self, text: str, **kwargs):
        """Имитация Message.answer для inline WebApp."""
        self._ack_text = text

        user_id = self.user_id
        if not user_id:
            logger.warning(
                "Невозможно отправить сообщение пользователю: отсутствует user_id"
            )
            return

        try:
            await self._bot.send_message(chat_id=user_id, text=text, **kwargs)
        except Exception as e:
            logger.error(f"Ошибка при отправке сообщения пользователю {user_id}: {e}")

    async def finalize(self):
        """Отвечает на WebAppQuery один раз, чтобы Telegram закрыл webview."""
        if self._finalized:
            return

        ack_text = (
            self._ack_text or "✅ Данные получены"
        ).strip() or "✅ Данные получены"
        result = InlineQueryResultArticle(
            id=_generate_inline_article_id(),
            title=_build_inline_article_title(ack_text),
            input_message_content=InputTextMessageContent(message_text=ack_text),
        )

        try:
            query_id = getattr(self._query_data, "id", "") or self._query_data.get(
                "id", ""
            )
            await self._bot.answer_web_app_query(
                web_app_query_id=query_id, result=result
            )
        except Exception as e:
            logger.error(f"Ошибка при ответе на inline WebAppQuery: {e}")
        finally:
            self._finalized = True


def _build_inline_article_title(text: str) -> str:
    """Формирует заголовок для InlineQueryResultArticle."""
    stripped = (text or "").strip()
    if not stripped:
        return "Сообщение из WebApp"
    return stripped[:64]


def _generate_inline_article_id() -> str:
    """Генерирует уникальный идентификатор для InlineQueryResultArticle."""
    return f"inline-{uuid.uuid4()}"


async def _handle_update_cart(message: Message, data: dict, user_id: int):
    """Обрабатывает обновление корзины из Web App."""
    cart_items = data.get("cart", [])
    current_cart = get_user_cart(user_id)

    # Очищаем корзину перед обновлением, чтобы избежать устаревших данных
    clear_user_cart(user_id)

    for item in cart_items:
        product_id = item.get("id")
        quantity = item.get("quantity")
        if product_id and quantity is not None:
            update_cart_item_quantity(user_id, product_id, quantity)

    cart_count = sum(get_user_cart(user_id).values())
    # CRITICAL: DO NOT DELETE - REQUIRED FOR INLINE BUTTONS FUNCTIONALITY
    # await message.answer(
    #     f"Корзина обновлена. Товаров в корзине: {cart_count}.",
    #     reply_markup=generate_inline_main_menu(cart_items_count=cart_count)
    # )

    # Use reply keyboard instead
    await message.answer(
        f"Корзина обновлена. Товаров в корзине: {cart_count}.",
        reply_markup=generate_reply_main_menu(),
    )
    logger.info(
        f"Корзина пользователя {user_id} успешно обновлена из Web App. "
        f"Текущая корзина: {get_user_cart(user_id)}"
    )


async def _handle_checkout_order(message: Message, data: dict, user_id: int):
    """Обрабатывает оформление заказа из Web App."""
    try:

        order_details = data.get("order_details")
        cart_items = data.get("cart_items")
        total_amount = data.get("total_amount")

        # ИЗМЕНЕНИЕ: Более детальная проверка данных заказа
        if not order_details or not cart_items:
            logger.error(
                f"Неполные данные заказа от пользователя {user_id}. "
                f"order_details: {order_details}, cart_items: {cart_items}"
            )
            await message.answer(
                "Ошибка при оформлении заказа. Пожалуйста, попробуйте снова.",
                reply_markup=generate_reply_main_menu(),
            )
            return

        # Проверяем total_amount отдельно с более детальным логированием
        if total_amount is None:
            logger.error(
                f"total_amount is None для пользователя {user_id}. "
                f"order_details: {order_details}, cart_items: {cart_items}"
            )
            await message.answer(
                "❌ Ошибка валидации данных:\n• Field total_amount must be number, got NoneType",
                reply_markup=generate_reply_main_menu(),
            )
            return

        # Проверяем, что корзина не пустая
        if len(cart_items) == 0:
            logger.warning(
                f"Попытка оформить заказ с пустой корзиной от пользователя {user_id}"
            )
            await message.answer(
                "Корзина пуста. Пожалуйста, добавьте товары в корзину перед оформлением заказа.",
                reply_markup=generate_reply_main_menu(),
            )
            return

        # Проверяем, что сумма заказа больше 0
        if total_amount <= 0:
            logger.warning(
                f"Попытка оформить заказ с нулевой суммой от пользователя {user_id}"
            )
            await message.answer(
                "Сумма заказа должна быть больше нуля. Пожалуйста, добавьте товары в корзину.",
                reply_markup=generate_reply_main_menu(),
            )
            return

        # Очищаем корзину ПЕРЕД обработкой заказа, чтобы избежать дублирования
        try:
            clear_user_cart(user_id)
        except Exception as e:
            logger.error(f"Ошибка при очистке корзины: {e}")

        if order_details.get("deliveryMethod") == "pickup":
            pass
        elif order_details.get("deliveryMethod") == "courier":
            pass

        order_number = await generate_order_number()

        # Отправляем уведомления синхронно (как в master)
        try:
            await _send_order_notifications(
                order_details, cart_items, total_amount, order_number, user_id
            )
        except Exception as notification_error:
            logger.error(f"Ошибка при отправке уведомлений: {notification_error}")
            logger.error(f"Тип ошибки: {type(notification_error).__name__}")
            # Продолжаем выполнение даже если уведомления не отправились

        # Отправляем краткое подтверждение пользователю (как в master)
        try:
            await message.answer(
                f"✅ Заказ оформлен! Детали отправлены вам в личные сообщения.",
                reply_markup=generate_reply_main_menu(),
            )
        except Exception as e:
            logger.error(f"Ошибка при отправке ответа пользователю: {e}")
            # Пытаемся отправить простой ответ без форматирования
            try:
                await message.answer(f"Заказ {order_number} оформлен!")
            except Exception as e2:
                logger.error(f"Критическая ошибка при отправке ответа: {e2}")

    except Exception as e:
        logger.error(
            f"Критическая ошибка при обработке заказа для пользователя {user_id}: {e}"
        )
        await message.answer(
            "Произошла ошибка при оформлении заказа. Пожалуйста, попробуйте позже или свяжитесь с нами.",
            reply_markup=generate_reply_main_menu(),
        )


async def _handle_critical_error_report(message: Message, data: dict, user_id: int):
    """Обработка критических ошибок от клиентов."""
    try:
        error_message = data.get("error", "Unknown error")
        timestamp = data.get("timestamp", "Unknown time")
        user_agent = data.get("userAgent", "Unknown UA")
        telegram_available = data.get("telegramAvailable", False)
        web_app_available = data.get("webAppAvailable", False)
        init_data_available = data.get("initDataAvailable", False)

        # Формируем сообщение для администратора
        admin_message = f"""🚨 КРИТИЧЕСКАЯ ОШИБКА В WEBAPP

👤 Пользователь: {user_id}
⏰ Время: {timestamp}
🌐 User Agent: {user_agent[:100]}...

📱 Telegram API:
• Telegram доступен: {telegram_available}
• WebApp доступен: {web_app_available}  
• InitData доступен: {init_data_available}

❌ Ошибка:
{error_message}

🔍 Это объясняет проблемы с мобильными клиентами!"""

        # Отправляем уведомление администратору
        await send_critical_error_notification_to_admin(admin_message, user_id)

        logger.error(f"🚨 CRITICAL ERROR REPORT from user {user_id}: {error_message}")

        # Отвечаем пользователю
        await safe_send_message(
            message,
            "⚠️ Обнаружена техническая проблема. Мы работаем над её решением.",
            reply_markup=generate_reply_main_menu(),
        )

    except Exception as e:
        logger.error(
            f"Ошибка при обработке критической ошибки от пользователя {user_id}: {e}"
        )


async def send_critical_error_notification_to_admin(message: str, user_id: int):
    """Send critical error notification to admin using global bot instance."""
    try:
        global bot
        if bot is None:
            logger.error("Global bot not initialized, cannot send notification")
            return
        
        # Отправляем только ADMIN_CHAT_ID_01 (все ошибки)
        admin_chat_id_01 = ADMIN_CHAT_ID_01
        if admin_chat_id_01:
            try:
                await bot.send_message(
                    chat_id=admin_chat_id_01, text=message, parse_mode=ParseMode.HTML
                )
                logger.info(f"Critical error notification sent to admin {admin_chat_id_01} from user {user_id}")
            except Exception as e:
                logger.error(f"Failed to send notification to admin {admin_chat_id_01}: {e}")
                # Fallback: попробовать отправить в основной чат
                try:
                    await bot.send_message(
                        chat_id=ADMIN_CHAT_ID, 
                        text=f"⚠️ Fallback notification:\n{message}", 
                        parse_mode=ParseMode.HTML
                    )
                    logger.info(f"Fallback notification sent to main admin {ADMIN_CHAT_ID}")
                except Exception as fallback_e:
                    logger.error(f"Fallback notification also failed: {fallback_e}")
        
        logger.info(f"Critical error notification processing completed for user {user_id}")

    except Exception as e:
        logger.error(f"Failed to send critical error notification to admin: {e}")


async def _send_order_notifications(
    order_details: dict,
    cart_items: list,
    total_amount: float,
    order_number: str,
    user_id: int,
):
    """Отправляет уведомления о новом заказе."""
    try:

        # Валидация входных данных
        if not order_details or not cart_items or total_amount is None:
            logger.error(
                f"Неверные данные для уведомлений: order_details={order_details}, cart_items={cart_items}, total_amount={total_amount}"
            )
            return

        delivery_method = order_details.get("deliveryMethod", "N/A")
        delivery_text = DELIVERY_MAP.get(order_details.get("deliveryMethod"), "N/A")
        phone_number = order_details.get("phone", "N/A")
        formatted_phone = format_phone_telegram(phone_number)

        # Формируем сообщение для Telegram
        try:
            telegram_order_summary = _format_telegram_order_summary(
                order_number,
                order_details,
                cart_items,
                total_amount,
                formatted_phone,
                delivery_text,
                user_id,
            )
        except Exception as e:
            logger.error(f"Ошибка при формировании сообщения для Telegram: {e}")
            # Создаем простое сообщение как fallback
            user_link_fallback = (
                f"\n[💬 Написать клиенту](tg://user?id={user_id})" if user_id else ""
            )
            telegram_order_summary = f"*НОВЫЙ ЗАКАЗ {order_number}*\n\nОшибка при формировании детального сообщения. Проверьте логи.{user_link_fallback}"

        # ИЗМЕНЕНИЕ: Отправка сообщения администраторам в Telegram с retry
        admin_ids = [ADMIN_CHAT_ID]
        # Добавляем второго админа, если он задан и отличается
        if ADMIN_CHAT_ID_01 and ADMIN_CHAT_ID_01 != ADMIN_CHAT_ID:
            admin_ids.append(ADMIN_CHAT_ID_01)
        
        for admin_id in admin_ids:
            try:
                logger.info(f"Отправляем заказ {order_number} администратору {admin_id} в Telegram...")
                
                # Простая retry логика без сложных timeout'ов
                max_retries = 3
                for attempt in range(max_retries):
                    try:
                        await bot.send_message(
                            chat_id=int(admin_id),
                            text=telegram_order_summary,
                            parse_mode=ParseMode.MARKDOWN,
                        )
                        logger.info(f"✅ Заказ {order_number} успешно отправлен администратору {admin_id} (попытка {attempt + 1})")
                        break
                    except Exception as e:
                        logger.error(f"❌ Ошибка при отправке заказа {order_number} администратору {admin_id} (попытка {attempt + 1}): {e}")
                        if attempt < max_retries - 1:
                            await asyncio.sleep(2 ** attempt)  # Exponential backoff: 1s, 2s, 4s
                        else:
                            logger.error(f"❌ Не удалось отправить заказ {order_number} администратору {admin_id} после {max_retries} попыток")
                            
            except Exception as e:
                logger.error(f"❌ Ошибка при отправке заказа {order_number} администратору {admin_id}: {e}")

        # ИЗМЕНЕНИЕ: Формируем тело email и отправляем его
        try:
            email_subject = (
                f"Новый заказ {order_number} от "
                f"{order_details.get('firstName', '')} {order_details.get('lastName', '')} - "
                f"{total_amount:.2f} р."
            )
            email_body = _format_email_body(
                order_number, order_details, cart_items, total_amount, delivery_text
            )
        except Exception as e:
            logger.error(f"Ошибка при формировании email уведомления: {e}")
            # Создаем простое email как fallback
            email_subject = f"Новый заказ {order_number}"
            email_body = f"""
            <html>
            <body>
                <h2>Новый заказ {order_number}</h2>
                <p>Ошибка при формировании детального email. Проверьте логи.</p>
                <p>Покупатель: {order_details.get('firstName', 'N/A')} {order_details.get('lastName', 'N/A')}</p>
                <p>Сумма: {total_amount:.2f} р.</p>
            </body>
            </html>
            """

        # Отправка email администраторам (поддержка двух админов)
        if config.ENABLE_ADMIN_EMAIL_NOTIFICATIONS:
            admin_emails = [ADMIN_EMAIL]
            if ADMIN_EMAIL_01 and ADMIN_EMAIL_01 != ADMIN_EMAIL:
                admin_emails.append(ADMIN_EMAIL_01)
            
            for idx, admin_email in enumerate(admin_emails):
                if admin_email:
                    admin_email_password = config.ADMIN_EMAIL_PASSWORD
                    admin_sender_email = ADMIN_EMAIL
                    # Для второго админа используем его собственный email и пароль, если они заданы
                    if idx == 1:
                        if ADMIN_EMAIL_01:
                            admin_sender_email = ADMIN_EMAIL_01
                        if ADMIN_EMAIL_PASSWORD_01:
                            admin_email_password = ADMIN_EMAIL_PASSWORD_01
                        
                    if admin_email_password:
                        # ИСПРАВЛЕНО: Отправляем email в фоне с ограничением
                        _create_logged_task_with_limit(
                            send_email_notification(
                                admin_email, email_subject, email_body, "Пекарня Дражина", 
                                sender_email=admin_sender_email,
                                sender_password=admin_email_password
                            ),
                            description=f"admin email notification for {order_number} to {admin_email}",
                        )
                        logger.info(f"📧 Email уведомление о заказе {order_number} отправлено администратору {admin_email}")
                    else:
                        logger.error(
                            f"Переменная окружения ADMIN_EMAIL_PASSWORD не установлена для {admin_email}. "
                            "Email уведомление не будет отправлено."
                        )
                else:
                    logger.warning(
                        f"ADMIN_EMAIL ({admin_email}) не установлен. Email уведомление не будет отправлено."
                    )
        else:
            logger.info(f"📧 Email уведомления администратору отключены (ENABLE_ADMIN_EMAIL_NOTIFICATIONS=false)")

        # Отправляем подтверждение заказа клиенту в Telegram с retry (как в master)
        if user_id:
            try:
                logger.info(f"Отправляем подтверждение заказа {order_number} клиенту {user_id} в Telegram...")
                customer_message = _format_customer_telegram_message(
                    order_number, order_details, cart_items, total_amount, delivery_text
                )
                
                # Простая retry логика без сложных timeout'ов
                max_retries = 3
                for attempt in range(max_retries):
                    try:
                        await bot.send_message(
                            chat_id=user_id,
                            text=customer_message,
                            parse_mode=ParseMode.MARKDOWN,
                        )
                        logger.info(f"✅ Подтверждение заказа {order_number} успешно отправлено клиенту {user_id} (попытка {attempt + 1})")
                        break
                    except Exception as e:
                        logger.error(f"❌ Ошибка при отправке подтверждения клиенту {user_id} (попытка {attempt + 1}): {e}")
                        if attempt < max_retries - 1:
                            await asyncio.sleep(2 ** attempt)  # Exponential backoff: 1s, 2s, 4s
                        else:
                            logger.error(f"❌ Не удалось отправить подтверждение клиенту {user_id} после {max_retries} попыток")
                            
            except Exception as e:
                logger.error(f"❌ Ошибка при отправке подтверждения клиенту {user_id}: {e}")
        else:
            logger.warning(
                "User ID не доступен. Подтверждение заказа в Telegram клиенту не будет отправлено."
            )

        # Отправляем письмо пользователю
        user_email = order_details.get("email")
        if user_email:
            try:
                user_email_subject = (
                    f"Вы сделали заказ {order_number} в Telegram боте Пекарни Дражина"
                )
                user_email_body = _format_user_email_body(
                    order_number, order_details, cart_items, total_amount
                )
                _create_logged_task_with_limit(
                    send_email_notification(
                        user_email,
                        user_email_subject,
                        user_email_body,
                        "Пекарня Дражина",
                    ),
                    description=f"customer email notification for {order_number}",
                )
            except Exception as e:
                logger.error(f"Ошибка при отправке письма пользователю: {e}")
        else:
            logger.warning(
                "Email пользователя не указан. Письмо пользователю не будет отправлено."
            )

    except Exception as e:
        logger.error(
            f"Критическая ошибка при отправке уведомлений для заказа {order_number}: {e}"
        )
        logger.error(f"Детали ошибки: {type(e).__name__}: {str(e)}")
        # Не перебрасываем ошибку, чтобы не прерывать обработку заказа
        logger.warning("Продолжаем обработку заказа без уведомлений")


def _format_customer_telegram_message(
    order_number: str,
    order_details: dict,
    cart_items: list,
    total_amount: float,
    delivery_text: str,
) -> str:
    """Форматирует сообщение с подтверждением заказа для клиента в Telegram."""

    # Формируем список товаров
    items_text = ""
    for item in cart_items:
        try:
            price_float = float(item.get("price", 0))
            quantity = int(item.get("quantity", 0))
            item_total = price_float * quantity
            items_text += f"• {item.get('name', 'N/A')} — {quantity} шт. x {price_float:.2f} р. = {item_total:.2f} р.\n"
        except (ValueError, TypeError) as e:
            logger.error(f"Ошибка при форматировании товара {item.get('name', 'Unknown')}: {e}")
            items_text += f"• {item.get('name', 'N/A')} — {item.get('quantity', 0)} шт. x {item.get('price', 0)} р. (ошибка форматирования)\n"

    # Формируем информацию о доставке
    delivery_info = ""
    if order_details.get("deliveryMethod") == "courier":
        delivery_info = f"""📍 *Адрес доставки:*
{order_details.get('city', 'N/A')}, {order_details.get('addressLine', 'N/A')}
📅 *Дата доставки:* {order_details.get('deliveryDate', 'N/A')}"""
        if order_details.get("comment"):
            delivery_info += f"\n💬 *Комментарий:* {order_details.get('comment')}"

    elif order_details.get("deliveryMethod") == "pickup":
        pickup_address_id = order_details.get("pickupAddress")
        pickup_details = (
            _get_pickup_details(pickup_address_id)
            if pickup_address_id
            else {"name": "N/A", "address": "N/A", "hours": "N/A"}
        )

        delivery_info = f"""🏪 *Пункт самовывоза:* {pickup_details['name']}
📍 *Адрес самовывоза:* {pickup_details['address']}
🕐 *Время работы:* {pickup_details['hours']}
📅 *Дата самовывоза:* {order_details.get('deliveryDate', 'N/A')}"""
        if order_details.get("commentPickup"):
            delivery_info += f"\n💬 *Комментарий:* {order_details.get('commentPickup')}"

    # Формируем информацию о способе оплаты
    payment_method = order_details.get("paymentMethod", "N/A")
    payment_text = ""
    if payment_method == "cash":
        payment_text = "Оплата наличными при получении товара"
    elif payment_method == "card":
        payment_text = "Оплата картой при получении товара"
    elif payment_method == "erip":
        payment_text = "Онлайн оплата ЕРИП"
    else:
        payment_text = f"Способ оплаты: {payment_method}"

    message = f"""✅ *ЗАКАЗ ПОДТВЕРЖДЕН!*

🧾 *Номер заказа:* `{order_number}`

👤 *Ваши данные:*
{order_details.get('lastName', 'N/A')} {order_details.get('firstName', 'N/A')} {order_details.get('middleName', 'N/A')}
📞 Телефон: `{order_details.get('phone', 'N/A')}`
📧 Email: `{order_details.get('email', 'N/A')}`

🛒 *Ваш заказ:*
{items_text}
💰 *Общая сумма: {total_amount:.2f} р.*

🚚 *Способ получения:* {delivery_text}
{delivery_info}

💳 *Способ оплаты:* {payment_text}

📞 *Мы свяжемся с вами в ближайшее время для подтверждения заказа.*

Спасибо за ваш заказ! 🙏"""

    return message


def _format_telegram_order_summary(
    order_number: str,
    order_details: dict,
    cart_items: list,
    total_amount: float,
    formatted_phone: str,
    delivery_text: str,
    user_id: int = None,
) -> str:
    """Форматирует сводку заказа для Telegram."""

    # Формируем кликабельную ссылку на пользователя, если user_id доступен
    user_link = ""
    if user_id:
        user_link = f"\n[💬 Написать клиенту](tg://user?id={user_id})"

    # Формируем список товаров
    items_text = ""
    for i, item in enumerate(cart_items, 1):
        try:
            quantity = int(item.get("quantity", 0))
            items_text += f"{i}. {item.get('name', 'N/A')} ({quantity} шт.)\n"
        except (ValueError, TypeError):
            items_text += f"{i}. {item.get('name', 'N/A')} ({item.get('quantity', 0)} шт.)\n"

    # Определяем способ доставки и формируем соответствующий текст
    delivery_method = order_details.get("deliveryMethod", "")
    
    if delivery_method == "pickup":
        # Самовывоз
        pickup_address_id = order_details.get("pickupAddress")
        pickup_details = (
            _get_pickup_details(pickup_address_id)
            if pickup_address_id
            else {"name": "N/A", "address": "N/A", "hours": "N/A"}
        )
        
        summary = (
            f"Новый заказ {order_number}\n"
            f"на сумму {total_amount:.0f} р.\n"
            f"-----\n"
            f"{items_text}\n"
            f"-----\n"
            f"Фамилия: {order_details.get('lastName', 'N/A')}\n"
            f"Имя: {order_details.get('firstName', 'N/A')}\n"
            f"Отчество: {order_details.get('middleName', 'N/A')}\n"
            f"Телефон: {formatted_phone}{user_link}\n"
            f"Способ оплаты: {_get_payment_text(order_details.get('paymentMethod', 'N/A'))}\n"
            f"Способ доставки: Самовывоз ({pickup_details['name']})\n"
            f"Дата доставки: {order_details.get('deliveryDate', 'N/A')}\n"
            f"Комментарий к заказу: {order_details.get('commentPickup', '')}\n"
        )
        
    elif delivery_method == "courier":
        # Курьер
        summary = (
            f"Новый заказ {order_number}\n"
            f"на сумму {total_amount:.0f} р.\n"
            f"-----\n"
            f"{items_text}\n"
            f"-----\n"
            f"Фамилия: {order_details.get('lastName', 'N/A')}\n"
            f"Имя: {order_details.get('firstName', 'N/A')}\n"
            f"Отчество: {order_details.get('middleName', 'N/A')}\n"
            f"Телефон: {formatted_phone}{user_link}\n"
            f"Способ оплаты: {_get_payment_text(order_details.get('paymentMethod', 'N/A'))}\n"
            f"Способ доставки: Курьер\n"
            f"Адрес доставки: {order_details.get('city', 'N/A')}, {order_details.get('addressLine', 'N/A')}\n"
            f"Дата доставки: {order_details.get('deliveryDate', 'N/A')}\n"
            f"Комментарий к заказу: {order_details.get('comment', '')}\n"
        )
    else:
        # Fallback для неизвестных способов доставки
        summary = (
            f"Новый заказ {order_number}\n"
            f"на сумму {total_amount:.0f} р.\n"
            f"-----\n"
            f"{items_text}\n"
            f"-----\n"
            f"Фамилия: {order_details.get('lastName', 'N/A')}\n"
            f"Имя: {order_details.get('firstName', 'N/A')}\n"
            f"Отчество: {order_details.get('middleName', 'N/A')}\n"
            f"Телефон: {formatted_phone}{user_link}\n"
            f"Способ оплаты: {_get_payment_text(order_details.get('paymentMethod', 'N/A'))}\n"
            f"Способ доставки: {delivery_text}\n"
            f"Дата доставки: {order_details.get('deliveryDate', 'N/A')}\n"
            f"Комментарий к заказу: {order_details.get('comment', '')}\n"
        )

    return summary


def _get_payment_text(payment_method: str) -> str:
    """Возвращает текст способа оплаты."""
    if payment_method == "cash":
        return "Оплата наличными при получении товара"
    elif payment_method == "card":
        return "Оплата картой при получении товара"
    elif payment_method == "erip":
        return "Онлайн оплата ЕРИП"
    else:
        return f"Способ оплаты: {payment_method}"


def _format_payment_method_html(payment_method: str) -> str:
    """Форматирует способ оплаты для HTML."""
    if payment_method == "cash":
        return "Оплата наличными при получении товара"
    elif payment_method == "card":
        return "Оплата картой при получении товара"
    elif payment_method == "erip":
        return "Онлайн оплата ЕРИП"
    else:
        return f"Способ оплаты: {payment_method}"


def _get_pickup_details(pickup_address_id: str) -> dict:
    """Возвращает детальную информацию о пункте самовывоза по ID."""
    pickup_details = {
        "1": {
            "name": "ТЦ Green City",
            "address": "г. Минск, ул. Притыцкого, 156, напротив 7-8 касс",
            "hours": "пн-вс. 10:00 - 22:00",
        },
        "2": {
            "name": "ТЦ Замок",
            "address": 'г. Минск, пр-т.Победителей, 65, 1-й этаж, на углу магазина "Ив Роше"',
            "hours": "пн-вс. 10:00 - 22:00",
        },
        "3": {
            "name": "Новая Боровая",
            "address": "Копище, ул.Авиационная, 8",
            "hours": "пн-вс. 08:30 - 22:00",
        },
        "5": {
            "name": "ул. Л. Беды 26",
            "address": "Минск, ул. Л.Беды, 26, внутри помещения винного магазина WINE&SPIRITS",
            "hours": "пн-вс. с 09-00 до 21-00",
        },
        "6": {
            "name": "Маяк Минска – ул. Мстиславца 8",
            "address": "г. Минск, ул. Мстиславца, 8, вход со двора напротив детской площадки, рядом с 3 подъездом жилого дома",
            "hours": "пн-вс. с 8:30 до 21:00",
        },
        "7": {
            "name": "г. Заславль",
            "address": 'г. Заславль, ул. Вокзальная, 11, железнодорожная станция "Беларусь"',
            "hours": "ежедневно с 7-00 до 19-00",
        },
        "8": {
            "name": "Минск Мир, ул. Лученка 1",
            "address": "г. Минск, ул. Лученка, 1, внутри помещения винного магазина WINE&SPIRITS",
            "hours": "ежедневно с 9:30 до 21:30",
        },
        "9": {
            "name": "ЖК Пирс, а/г Ратомка Морской риф 1/4",
            "address": "а/г Ратомка ул. Морской риф 1/4, вход со стороны улицы вверх по лестнице на второй этаж.",
            "hours": "пн-вс. с 8:00 до 20:00",
        },
        "10": {
            "name": "ул. Нововиленская, 45",
            "address": "г. Минск, ул. Нововиленская 45.",
            "hours": "пн-вс. с 8:00 до 20:00",
        },
    }
    return pickup_details.get(
        pickup_address_id,
        {"name": "Неизвестный адрес", "address": "N/A", "hours": "N/A"},
    )


def _format_email_body(
    order_number: str,
    order_details: dict,
    cart_items: list,
    total_amount: float,
    delivery_text: str,
) -> str:
    """Форматирует тело письма для email уведомления."""
    # Формируем строки для условной вставки в HTML
    courier_city = (
        "<p><b>Город:</b> " + order_details.get("city", "N/A") + "</p>"
        if order_details.get("deliveryMethod") == "courier"
        else ""
    )
    courier_address = (
        "<p><b>Адрес:</b> " + order_details.get("addressLine", "N/A") + "</p>"
        if order_details.get("deliveryMethod") == "courier"
        else ""
    )
    courier_comment = (
        "<p><b>Комментарий к доставке:</b> "
        + order_details.get("comment", "N/A")
        + "</p>"
        if (
            order_details.get("deliveryMethod") == "courier"
            and order_details.get("comment")
        )
        else ""
    )

    # Обработка информации о самовывозе
    pickup_info = ""
    if order_details.get("deliveryMethod") == "pickup":
        pickup_address_id = order_details.get("pickupAddress")
        if pickup_address_id:
            pickup_details = _get_pickup_details(pickup_address_id)
            pickup_info = f"""
                <p><b>Пункт самовывоза:</b> {pickup_details['name']}</p>
                <p><b>Адрес пункта самовывоза:</b> {pickup_details['address']}</p>
                <p><b>Время работы:</b> {pickup_details['hours']}</p>
            """
        else:
            pickup_info = "<p><b>Адрес самовывоза:</b> N/A</p>"

    pickup_comment = (
        "<p><b>Комментарий к самовывозу:</b> "
        + order_details.get("commentPickup", "N/A")
        + "</p>"
        if (
            order_details.get("deliveryMethod") == "pickup"
            and order_details.get("commentPickup")
        )
        else ""
    )

    # Формируем строки таблицы для товаров
    table_rows = ""
    for item in cart_items:
        try:
            price_float = float(item.get("price", 0))
            quantity = int(item.get("quantity", 0))
            total_item = price_float * quantity
            table_rows += f"""
                                                <tr>
                                                    <td>{item.get('name', 'N/A')}</td>
                                                    <td>{quantity} шт.</td>
                                                    <td>{price_float:.2f} р.</td>
                                                    <td>{total_item:.2f} р.</td>
                                                </tr>
                                                """
        except (ValueError, TypeError) as e:
            logger.error(
                f"Ошибка при форматировании товара для email {item.get('name', 'Unknown')}: {e}"
            )
            table_rows += f"""
                                                <tr>
                                                    <td>{item.get('name', 'N/A')}</td>
                                                    <td>{item.get('quantity', 0)} шт.</td>
                                                    <td>ошибка</td>
                                                    <td>ошибка</td>
                                                </tr>
                                                """

    email_body = f"""
                    <html>
                    <head></head>
                    <body>
                        <h2>Новый заказ {order_number}</h2>
                        <h3>Покупатель:</h3>
                        <ul>
                            <li><b>Фамилия:</b> {order_details.get('lastName', 'N/A')}</li>
                            <li><b>Имя:</b> {order_details.get('firstName', 'N/A')}</li>
                            <li><b>Отчество:</b> {order_details.get('middleName', 'N/A')}</li>
                            <li><b>Телефон:</b> {order_details.get('phone', 'N/A')}</li>
                            <li><b>Email:</b> {order_details.get('email', 'N/A')}</li>
                            <li><b>Дата доставки/самовывоза:</b> {order_details.get('deliveryDate', 'N/A')}</li>
                        </ul>
                        <h3>Способ получения: {delivery_text}</h3>
                        {courier_city}
                        {courier_address}
                        {courier_comment}
                        {pickup_info}
                        {pickup_comment}

                        <h3>💳 Способ оплаты:</h3>
                        {_format_payment_method_html(order_details.get('paymentMethod', 'N/A'))}

                        <h3>🛍️ Состав заказа:</h3>
                        <table border="1" cellpadding="5" cellspacing="0" style="width:100%; border-collapse: collapse;">
                            <thead>
                                <tr>
                                    <th>Название</th>
                                    <th>Кол-во</th>
                                    <th>Цена за шт.</th>
                                    <th>Всего</th>
                                </tr>
                            </thead>
                            <tbody>
                                {table_rows}
                            </tbody>
                        </table>
                        <h3>Общая сумма заказа: {total_amount:.2f} р.</h3>
                    </body>
                    </html>
                    """
    return email_body


def _format_user_email_body(
    order_number: str, order_details: dict, cart_items: list, total_amount: float
) -> str:
    """Форматирует письмо для пользователя с подтверждением заказа."""

    # Проверяем доступность данных продуктов
    global products_data
    if not products_data:
        logger.error("Данные продуктов не загружены!")
        products_data = {}

    # Создаем кэш для быстрого поиска товаров по ID
    products_cache = {}
    for category_products in products_data.values():
        for product in category_products:
            products_cache[product.get("id")] = product

    # Формируем строки таблицы для товаров
    table_rows = ""
    for item in cart_items:
        try:
            price_float = float(item.get("price", 0))
            quantity = int(item.get("quantity", 0))
            total_item = price_float * quantity

            # Получаем полную информацию о товаре из кэша
            product_id = item.get("id")
            full_product_info = products_cache.get(product_id)

            # Используем полную информацию о товаре или данные из корзины
            product_name = (
                full_product_info.get("name", item.get("name", "N/A"))
                if full_product_info
                else item.get("name", "N/A")
            )
            product_image = (
                full_product_info.get("image_url", "") if full_product_info else ""
            )
            product_url = (
                full_product_info.get("url", "#") if full_product_info else "#"
            )
            product_weight = (
                full_product_info.get("weight", "N/A") if full_product_info else "N/A"
            )

            table_rows += f"""
                                                <tr>
                                                    <td style="font-family:Arial;text-align:left;color:#111111">
                                                        <img src="{product_image}" alt="{product_name}" 
                                                             title="{product_name}" style="width:90px;height:113px">
                                                    </td>
                                                    <td style="font-family:Arial;text-align:left;color:#111111">
                                                        <a href="{product_url}" style="color:#348eda" target="_blank">
                                                            {product_name}
                                                        </a>
                                                    </td>
                                                    <td style="font-family:Arial;text-align:left;color:#111111">{quantity} шт.</td>
                                                    <td style="font-family:Arial;text-align:left;color:#111111">{product_weight} гр.</td>
                                                    <td style="font-family:Arial;text-align:left;color:#111111">{price_float:.2f} р.</td>
                                                </tr>
                                                """
        except (ValueError, TypeError) as e:
            logger.error(
                f"Ошибка при форматировании товара для письма пользователю {item.get('name', 'Unknown')}: {e}"
            )
            table_rows += f"""
                                                <tr>
                                                    <td style="font-family:Arial;text-align:left;color:#111111">-</td>
                                                    <td style="font-family:Arial;text-align:left;color:#111111">{item.get('name', 'N/A')}</td>
                                                    <td style="font-family:Arial;text-align:left;color:#111111">{item.get('quantity', 0)} шт.</td>
                                                    <td style="font-family:Arial;text-align:left;color:#111111">-</td>
                                                    <td style="font-family:Arial;text-align:left;color:#111111">-</td>
                                                </tr>
                                                """

    # Формируем информацию о доставке
    delivery_info = ""
    if order_details.get("deliveryMethod") == "courier":
        delivery_info = f"""
        <p style="font-family:Arial;color:#111111;margin:20px">
            <strong>Способ получения:</strong> Доставка курьером<br>
            <strong>Город:</strong> {order_details.get('city', 'N/A')}<br>
            <strong>Адрес:</strong> {order_details.get('addressLine', 'N/A')}<br>
            <strong>Дата доставки:</strong> {order_details.get('deliveryDate', 'N/A')}
        </p>
        """
        if order_details.get("comment"):
            delivery_info += f"""
        <p style="font-family:Arial;color:#111111;margin:20px">
            <strong>Комментарий к доставке:</strong> {order_details.get('comment')}
        </p>
        """

    elif order_details.get("deliveryMethod") == "pickup":
        pickup_address_id = order_details.get("pickupAddress")
        pickup_details = (
            _get_pickup_details(pickup_address_id)
            if pickup_address_id
            else {"name": "N/A", "address": "N/A", "hours": "N/A"}
        )

        delivery_info = f"""
        <p style="font-family:Arial;color:#111111;margin:20px">
            <strong>Способ получения:</strong> Самовывоз<br>
            <strong>Пункт самовывоза:</strong> {pickup_details['name']}<br>
            <strong>Адрес пункта самовывоза:</strong> {pickup_details['address']}<br>
            <strong>Время работы:</strong> {pickup_details['hours']}<br>
            <strong>Дата самовывоза:</strong> {order_details.get('deliveryDate', 'N/A')}
        </p>
        """
        if order_details.get("commentPickup"):
            delivery_info += f"""
        <p style="font-family:Arial;color:#111111;margin:20px">
            <strong>Комментарий к самовывозу:</strong> {order_details.get('commentPickup')}
        </p>
        """

    user_email_body = f"""
    <html>
    <head></head>
    <body>
        <div style="margin:0;padding:0;background:#f6f6f6">
            <div style="height:100%;padding-top:20px;background:#f6f6f6">
                <a href="https://drazhin.by" target="_blank">
                    <img style="display:block;margin:auto" src="https://drazhin.by//content/other/email_logo_drazhin.png" alt="https://drazhin.by">
                </a>

                <table style="padding:0 20px 20px 20px;width:100%;background:#f6f6f6;margin-top:10px">
                    <tbody>
                        <tr>
                            <td></td>
                            <td style="border:1px solid #f0f0f0;background:#ffffff;width:800px;margin:auto">
                                <div>
                                    <table style="width:100%">
                                        <tbody>
                                            <tr>
                                                <td>
                                                    <h3 style="font-family:Arial;color:#111111;font-weight:200;line-height:1.2em;margin:40px 20px;font-size:22px">
                                                        Вы сделали заказ {order_number} в Telegram боте Пекарни Дражина
                                                    </h3>

                                                    <p style="font-family:Arial;color:#111111;margin:20px">
                                                        <strong>Покупатель:</strong><br>
                                                        {order_details.get('lastName', 'N/A')} {order_details.get('firstName', 'N/A')} {order_details.get('middleName', 'N/A')}<br>
                                                        <strong>Телефон:</strong> {order_details.get('phone', 'N/A')}<br>
                                                        <strong>Email:</strong> {order_details.get('email', 'N/A')}
                                                    </p>

                                                    {delivery_info}

                                                    <h4 style="font-family:Arial;color:#111111;margin:20px">
                                                        <strong>Способ оплаты:</strong> {_format_payment_method_html(order_details.get('paymentMethod', 'N/A'))}
                                                    </h4>

                                                    <table style="width:90%;margin:auto">
                                                        <thead>
                                                            <tr>
                                                                <th style="font-family:Arial;text-align:left;color:#111111"> </th>
                                                                <th style="font-family:Arial;text-align:left;color:#111111">Наименование</th>
                                                                <th style="font-family:Arial;text-align:left;color:#111111">Количество</th>
                                                                <th style="font-family:Arial;text-align:left;color:#111111">Вес</th>
                                                                <th style="font-family:Arial;text-align:left;color:#111111">Стоимость</th>
                                                            </tr>
                                                        </thead>
                                                        <tbody>
                                                            {table_rows}
                                                        </tbody>
                                                    </table>

                                                    <h3 style="font-family:Arial;color:#111111;font-weight:200;line-height:1.2em;margin:40px 20px;font-size:22px">
                                                        Итого: <strong>{total_amount:.2f}</strong> р.
                                                    </h3>

                                                    <p style="font-family:Arial;color:#111111;margin:20px">
                                                        Спасибо за ваш заказ! Мы свяжемся с вами в ближайшее время для подтверждения.
                                                    </p>
                                                </td>
                                            </tr>
                                        </tbody>
                                    </table>
                                </div>
                            </td>
                            <td></td>
                        </tr>
                    </tbody>
                </table>

                <table style="clear:both!important;width:100%">
                    <tbody>
                        <tr>
                            <td></td>
                            <td>
                                <div>
                                    <table style="width:100%;text-align:center">
                                        <tbody>
                                            <tr>
                                                <td align="center">
                                                    <p style="font-family:Arial;color:#666666;font-size:12px">
                                                        <a href="https://drazhin.by" style="color:#999999" target="_blank">
                                                            Пекарня Дражина
                                                        </a>
                                                    </p>
                                                </td>
                                            </tr>
                                        </tbody>
                                    </table>
                                </div>
                            </td>
                            <td></td>
                        </tr>
                    </tbody>
                </table>
            </div>
        </div>
    </body>
    </html>
    """
    return user_email_body


@dp.message(lambda m: m.content_type == ContentType.TEXT)
async def block_text_input(message: Message):
    """Блокирует текстовый ввод, если он не является командой или кнопкой."""
    # Дополнительная проверка - не обрабатываем web_app_data
    if hasattr(message, "web_app_data") and message.web_app_data:
        return

    allowed_texts = list(CATEGORY_MAP.keys()) + [
        "О нас",
        "Наши адреса",
        "О доставке",
        "/start",
        "/menu",
    ]

    if message.text not in allowed_texts and not re.match(
        r"🛒 Проверить корзину(\s\(\d+\))?", message.text
    ):
        await safe_send_message(
            message,
            "⚠️ Пожалуйста, используйте кнопки внизу для управления ботом 👇",
            reply_markup=generate_reply_main_menu(),
        )


async def main():
    """Главная функция для запуска бота."""
    global bot

    # Add signal handlers for graceful shutdown
    import signal
    import sys

    def signal_handler(signum, frame):
        logger.info(f"🛑 Received signal {signum}, initiating graceful shutdown...")
        # Set shutdown flag to stop the main loop
        global shutdown_requested
        shutdown_requested = True
        # Cancel all running tasks
        for task in asyncio.all_tasks():
            if not task.done():
                task.cancel()
        logger.info("🔄 All tasks cancelled, shutting down...")

    signal.signal(signal.SIGTERM, signal_handler)
    signal.signal(signal.SIGINT, signal_handler)

    # ИСПРАВЛЕНО: Принудительно используем IPv4 (fix для A1 Cloud VPS где IPv6 не работает)
    # NOTE: aiogram 3.x creates its own session internally, we can't pass custom session
    # Instead, we rely on system-level IPv6 disable (sysctl) and per-module TCPConnector(family=AF_INET)

    # Инициализируем бота с оптимизациями (aiogram создаст свою сессию)
    bot = Bot(token=BOT_TOKEN, default=DefaultBotProperties(parse_mode=ParseMode.HTML))

    await load_products_data()
    # Загружаем счетчик заказов
    await load_order_counter()

    # Включение хендлера для Web App данных
    dp.message.register(handle_web_app_data, F.web_app_data)

    embedded_api_enabled = is_embedded_api_enabled()
    api_port = int(os.environ.get("PORT", 8080))
    runner = None
    site = None
    web_server_task = None

    if embedded_api_enabled:
        # Настраиваем API сервер
        runner = await setup_api_server()
        site = web.TCPSite(
            runner, "0.0.0.0", api_port
        )  # nosec B104 - Web server needs to bind to all interfaces
    else:
        logger.info(
            "Embedded API server disabled (EMBEDDED_API_ENABLED=false). Expecting external ASGI entrypoint."
        )

    # Запускаем security monitoring если включено
    security_task = None
    if config.ENABLE_SECURITY_MONITORING:
        from bot.security import start_continuous_monitoring
        security_task = asyncio.create_task(start_continuous_monitoring(BOT_TOKEN))
        logger.info("🔒 Security monitoring запущен")

    if embedded_api_enabled:
        # ИСПРАВЛЕНИЕ: Правильный способ запуска aiohttp сервера
        async def run_web_server():
            try:
                logger.info("🌐 Setting up web server...")
                await runner.setup()
                logger.info("🌐 Web server setup completed")
                logger.info("🌐 Starting web server...")

                # Правильный способ: используем site.start() и затем ждем
                await site.start()
                logger.info("🌐 Web server started, waiting forever...")

                # Ждем бесконечно, пока сервер не будет остановлен
                try:
                    while True:
                        await asyncio.sleep(3600)  # Ждем по часу
                except asyncio.CancelledError:
                    logger.info("🌐 Web server cancelled")
                    raise

            except Exception as e:
                logger.error(f"❌ Web server error: {e}")
                logger.error(f"❌ Web server error type: {type(e).__name__}")
                raise
            finally:
                logger.info("🌐 Cleaning up web server...")
                await runner.cleanup()
                logger.info("🌐 Web server cleanup completed")

        web_server_task = asyncio.create_task(run_web_server())
    else:
        logger.info(
            "Skipping embedded web server startup because EMBEDDED_API_ENABLED is set to false."
        )

    # Configure aiogram polling with more aggressive retry strategy
    bot_polling_task = asyncio.create_task(
        dp.start_polling(
            bot,
            timeout=60,  # Increased to 60 seconds for better stability
            relax=1.0,  # Increased to 1 second between requests for stability
            allowed_updates=[
                "message",
                "callback_query",
                "web_app_data",
            ],  # Only needed updates
            drop_pending_updates=True,  # Ignore old updates on restart
            handle_signals=False,  # systemd управляет сигналами
        )
    )

    if embedded_api_enabled:
        logger.info(f"API сервер запущен на http://0.0.0.0:{api_port}")
    else:
        logger.info(
            "API сервер обслуживается внешним ASGI процессом (embedded mode disabled)."
        )
    logger.info("Бот начал опрос...")

    try:
        # Создаем задачи с именами для диагностики
        bot_polling_task.set_name("BotPolling")
        if web_server_task:
            web_server_task.set_name("WebServer")
        if security_task:
            security_task.set_name("SecurityMonitoring")

        tasks = [bot_polling_task]
        if web_server_task:
            tasks.append(web_server_task)
        if security_task:
            tasks.append(security_task)

        # ИСПРАВЛЕНИЕ: Используем wait вместо gather для устойчивости
        logger.info("🚀 Запуск основных задач...")
        
        # Main loop with shutdown check
        while not shutdown_requested:
            try:
                done, pending = await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED, timeout=1.0)
                
                # Check if shutdown was requested
                if shutdown_requested:
                    logger.info("🛑 Shutdown requested, breaking main loop")
                    break
                
                # Process completed tasks
                for task in done:
                    if task.exception():
                        logger.error(f"❌ Задача завершилась с ошибкой: {task.exception()}")
                    else:
                        logger.info(f"✅ Задача завершилась корректно: {task.get_name()}")
                
                # Recreate tasks if needed
                tasks = [t for t in tasks if not t.done()]
                if not tasks:
                    logger.warning("⚠️ All tasks completed, recreating...")
                    tasks = [bot_polling_task]
                    if web_server_task and not web_server_task.done():
                        tasks.append(web_server_task)
                    if security_task and not security_task.done():
                        tasks.append(security_task)
                        
            except asyncio.TimeoutError:
                # Timeout is normal, continue checking shutdown flag
                continue

        # Cancel all remaining tasks
        logger.info("🛑 Cancelling all remaining tasks...")
        for task in tasks:
            if not task.done():
                logger.info(f"🛑 Отменяем задачу: {task.get_name()}")
                task.cancel()

    except asyncio.CancelledError:
        logger.info("🛑 Bot shutdown requested")
    except Exception as e:
        logger.error(f"❌ Unexpected error in main loop: {e}")
    finally:
        logger.info("🔄 Закрытие сессии бота...")
        await bot.session.close()
        logger.info("✅ Сессия бота закрыта.")




# ВАЖНО: Не запускаем main() здесь, так как используем start_bot.py
# if __name__ == "__main__":
#     asyncio.run(main())
