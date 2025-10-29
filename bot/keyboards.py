from aiogram.types import (
    ReplyKeyboardMarkup,
    KeyboardButton,
    InlineKeyboardMarkup,
    InlineKeyboardButton,
    WebAppInfo,
)
from typing import Optional, Union
from .config import SecureConfig

# Получаем URL из конфигурации
config = SecureConfig()
BASE_WEBAPP_URL = config.BASE_WEBAPP_URL

# Базовые URL для reply-кнопок (указаны явно по требованию)
MENU_URL = f"{BASE_WEBAPP_URL}?view=categories"
CART_URL = f"{BASE_WEBAPP_URL}?view=cart"

# def _build_web_app_url(view: str) -> str:
# """Формирует URL для inline-кнопок с учётом возможного query у BASE_WEBAPP_URL."""
# separator = '&' if '?' in BASE_WEBAPP_URL else '?'
# return f"{BASE_WEBAPP_URL}{separator}view={view}"

# Reply-клавиатура "назад в меню"
back_to_menu = ReplyKeyboardMarkup(
    keyboard=[[KeyboardButton(text="⬅️ Назад в меню")]],
    resize_keyboard=True,
    is_persistent=True,
    one_time_keyboard=False,
    input_field_placeholder="Выберите категорию или действие ⬇️",
)


def generate_reply_main_menu() -> ReplyKeyboardMarkup:

    keyboard = ReplyKeyboardMarkup(
        keyboard=[
            [KeyboardButton(text="Наше меню", web_app=WebAppInfo(url=MENU_URL))],
            [
                KeyboardButton(
                    text="🛒 Проверить корзину", web_app=WebAppInfo(url=CART_URL)
                )
            ],
            [
                KeyboardButton(text="Наши адреса"),
                KeyboardButton(text="О доставке"),
                KeyboardButton(text="О нас"),
            ],
        ],
        resize_keyboard=True,
        is_persistent=True,
        one_time_keyboard=False,
        input_field_placeholder="Выберите категорию или действие ⬇️",
    )
    return keyboard


# CRITICAL: DO NOT DELETE THIS FUNCTION - REQUIRED FOR INLINE BUTTONS FUNCTIONALITY
# This function is essential for inline keyboard generation and must be preserved during refactoring
# def generate_inline_main_menu(cart_items_count: Optional[int] = None) -> InlineKeyboardMarkup:
#     cart_button_text = "🛒 Проверить корзину"
#     if cart_items_count:
#         cart_button_text = f"{cart_button_text} ({cart_items_count})"

#     keyboard = InlineKeyboardMarkup(inline_keyboard=[
#         [
#             InlineKeyboardButton(
#                 text="Наше меню",
#                 web_app=WebAppInfo(url=MENU_URL)
#             )
#         ],
#         [
#             InlineKeyboardButton(
#                 text=cart_button_text,
#                 web_app=WebAppInfo(url=CART_URL)
#             )
#         ],
#         [
#             InlineKeyboardButton(text="Наши адреса", callback_data="info:addresses"),
#             InlineKeyboardButton(text="О доставке", callback_data="info:delivery"),
#             InlineKeyboardButton(text="О нас", callback_data="info:about"),
#         ]
#     ])
#     return keyboard


def generate_main_menu(
    menu_type: str = "inline", cart_items_count: Optional[int] = None
) -> Union[ReplyKeyboardMarkup, InlineKeyboardMarkup]:
    """
    Универсальная функция для создания главного меню.

    Args:
        menu_type: "reply", "inline" или "auto" (по умолчанию)
        cart_count: количество товаров в корзине (для будущих улучшений)

    Returns:
        ReplyKeyboardMarkup или InlineKeyboardMarkup в зависимости от типа
    """
    menu_type_normalized = (menu_type or "inline").lower()

    if menu_type_normalized == "reply":
        return generate_reply_main_menu()
    # CRITICAL: DO NOT DELETE - REQUIRED FOR INLINE BUTTONS FUNCTIONALITY
    # elif menu_type_normalized == "inline":
    #     return generate_inline_main_menu(cart_items_count=cart_items_count)
    # else:  # auto
    #     # По умолчанию возвращаем inline для WebApp совместимости с существующими тестами
    #     return generate_inline_main_menu(cart_items_count=cart_items_count)

    # Use reply keyboard as fallback for all cases
    return generate_reply_main_menu()
