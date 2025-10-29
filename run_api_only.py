#!/usr/bin/env python3
"""
Запуск только API сервера для VPS
Использует MODX API для получения данных о продуктах и категориях
"""

import asyncio
import logging
import os
import sys
from pathlib import Path
from dotenv import load_dotenv

# Загружаем переменные окружения
env_path = Path(__file__).parent / '.env'
load_dotenv(env_path)

# Добавляем корневую директорию проекта в Python path
project_root = Path(__file__).parent
sys.path.insert(0, str(project_root))

from bot.api_server import setup_api_server
from bot.config import config
from aiohttp import web

# Настраиваем логирование
logging.basicConfig(
    level=getattr(logging, config.LOG_LEVEL),
    format="%(asctime)s - %(name)s - %(levelname)s - %(message)s"
)

logger = logging.getLogger(__name__)

async def main():
    """Основная функция запуска API сервера"""
    logger.info("🚀 Запуск API сервера с MODX интеграцией...")
    
    # Получаем конфигурацию из переменных окружения
    host = os.environ.get('API_HOST', '0.0.0.0')
    port = int(os.environ.get('API_PORT', '8080'))
    
    logger.info(f"📡 API сервер будет запущен на {host}:{port}")
    logger.info(f"🔗 MODX API: {os.environ.get('MODX_API_BASE_URL', 'https://your-cms-domain.com/api')}")
    
    try:
        # Настраиваем API сервер
        app = await setup_api_server()
        
        # Запускаем сервер
        runner = web.AppRunner(app)
        await runner.setup()
        
        site = web.TCPSite(runner, host, port)
        await site.start()
        
        logger.info(f"✅ API сервер успешно запущен на http://{host}:{port}")
        logger.info("📋 Доступные эндпоинты:")
        logger.info(f"   - http://{host}:{port}/bot-app/ - Web App")
        logger.info(f"   - http://{host}:{port}/bot-app/api/products - Товары")
        logger.info(f"   - http://{host}:{port}/bot-app/api/categories - Категории")
        logger.info(f"   - http://{host}:{port}/bot-app/api/auth/token - Токен авторизации")
        
        # Ждем завершения
        try:
            await asyncio.Future()  # Запускаем бесконечный цикл
        except KeyboardInterrupt:
            logger.info("🛑 Получен сигнал остановки...")
        finally:
            await runner.cleanup()
            logger.info("✅ API сервер остановлен")
            
    except Exception as e:
        logger.error(f"❌ Ошибка запуска API сервера: {e}")
        sys.exit(1)

if __name__ == "__main__":
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        logger.info("🛑 Принудительная остановка...")
    except Exception as e:
        logger.error(f"❌ Критическая ошибка: {e}")
        sys.exit(1)