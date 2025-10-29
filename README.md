# 🥖 Bakery Mini App Server - Demo

A modern Telegram bot with web application for bakery orders, featuring real-time product catalog, shopping cart, and order management system.

> **⚠️ DEMO VERSION**: This is a demonstration version with placeholder data. Replace all placeholder values with your actual configuration before deployment.

## 🌟 Features

### 🤖 Telegram Bot

- **Interactive Menu System** - Dynamic keyboards with cart integration
- **Web App Integration** - Seamless transition to web interface
- **Order Processing** - Real-time order handling with notifications
- **Admin Notifications** - Email alerts for new orders
- **Security Features** - HMAC request signing, rate limiting, input validation

### 🌐 Web Application

- **Modern UI/UX** - Responsive design optimized for mobile devices
- **Product Catalog** - Real-time product data from MODX CMS
- **Shopping Cart** - Persistent cart with local storage
- **Customer Data Persistence** - Auto-save customer information for repeat orders
- **Order Management** - Complete checkout flow with validation
- **Progressive Web App** - Works offline with service worker

### 🔧 Technical Features

- **High Performance** - Async/await architecture with uvloop optimization
- **Caching System** - MODX API caching for improved response times
- **Security** - Comprehensive security measures and input validation
- **Monitoring** - Detailed logging and error tracking
- **Testing** - Comprehensive test suite with 90%+ coverage

## 🏗️ Architecture

```text
User
    ↓
https://yourdomain.com/bot-app/ (HTTPS, Let's Encrypt)
    ↓
Nginx (443) → Reverse Proxy
    ↓
Python Bot (127.0.0.1:8080)
    ↓
MODX API (https://your-cms-domain.com/api-*.json)
```

## 🚀 Quick Start

### Prerequisites

- Python 3.11+
- Git
- VPS with Ubuntu 22.04+ (for production)
- MODX CMS with API endpoints

### 1. Clone Repository

```bash
git clone https://github.com/yourusername/BakeryMiniAppServer.git
cd BakeryMiniAppServer
```

### 2. Install Dependencies

```bash
pip install -r requirements.txt
```

### 3. Configure Environment

```bash
cp env.example .env
# Edit .env with your configuration
```

### 4. Run Application

```bash
python bot/main.py
```

## 📋 Environment Variables

### Required Variables

```env
BOT_TOKEN=your_telegram_bot_token
ADMIN_CHAT_ID=your_admin_chat_id
ADMIN_EMAIL=your_email@example.com
ADMIN_EMAIL_PASSWORD=your_smtp_password
MODX_API_BASE_URL=https://your-cms-domain.com/api
```

### Optional Variables

```env
BASE_WEBAPP_URL=https://yourdomain.com/bot-app/
SMTP_SERVER=smtp.gmail.com
SMTP_PORT=587
MODX_API_BASE_URL=https://your-cms.com
HMAC_SECRET=your_hmac_secret_key
LOG_LEVEL=INFO
```

## 🛠️ Project Structure

```text
BakeryMiniAppServer/
├── bot/                          # Core bot application
│   ├── main.py                  # Main bot entry point
│   ├── api_server.py            # HTTP API server
│   ├── config.py                # Configuration management
│   ├── handlers.py              # Message handlers
│   ├── keyboards.py             # Keyboard generation
│   ├── parser.py                # Web scraping parser
│   ├── security_manager.py      # Security features
│   ├── security_middleware.py   # Security middleware
│   └── web_app/                 # Web application
│       ├── index.html           # Main web app
│       ├── script.js            # Frontend JavaScript
│       ├── style.css            # Styling
│       └── images/              # Assets
├── modx/                        # MODX API files
│   ├── modx_api_categories.php # Categories API
│   ├── modx_api_debug.php      # Debug API
│   └── modx_api_products.php   # Products API
├── deploy/                      # Deployment scripts
│   ├── build.sh                # Build script
│   └── deploy_webhook_test.sh  # Webhook test
├── mcp/                         # MCP servers
│   ├── telegram-bot-mcp/        # Bot MCP server
│   └── telegram-webapp-mcp/    # WebApp MCP server
├── data/                        # Application data
│   ├── modx_cache.json         # MODX API cache
│   ├── order_counter.json      # Order counter
│   └── products_scraped.json   # Product data
├── tests/                       # Test suite
│   ├── unit/                   # Unit tests
│   ├── integration/            # Integration tests
│   └── web_app/                # Web app tests
├── scripts/                     # Utility scripts
├── docs/                        # Documentation
├── env.production              # Production environment
├── env.vps                     # VPS environment
├── env.vps.example             # VPS environment example
├── parser_job.py              # Main parser script
├── run_parser.py             # Parser runner
├── scheduler_modx.py         # MODX scheduler
├── scheduler.py              # General scheduler
├── bakery-parser.service     # Systemd service
├── manage_parser.sh          # Service management
├── requirements.txt          # Python dependencies
└── README.md                 # This file
```

## 🚀 Deployment

### VPS Deployment (Recommended)

See [VPS_DEPLOYMENT_GUIDE.md](docs/deployment/VPS_DEPLOYMENT_GUIDE.md) for detailed VPS setup instructions.

### Quick Deploy Commands

```bash
# Deploy to VPS
ssh -i ~/.ssh/id_rsa ubuntu@your-vps-ip "\
  cd /path/to/BakeryMiniAppServer && \
  git pull origin main && \
  sudo systemctl restart bakery-bot"

# Check status
ssh -i ~/.ssh/id_rsa ubuntu@your-vps-ip "sudo systemctl status bakery-bot"
```

### GitHub Actions

Automated deployment is configured via GitHub Actions. See [GITHUB_DEPLOY_GUIDE.md](docs/deployment/GITHUB_DEPLOY_GUIDE.md) for setup.

## 🧪 Testing

### Run All Tests

```bash
python tests/run_tests.py
```

### Run Specific Test Categories

```bash
# Unit tests
python -m unittest discover tests/unit

# Integration tests
python -m unittest discover tests/integration

# Web app tests
node tests/web_app/test_script.js
```

### Test Coverage

- **Overall Coverage**: 90%+
- **Configuration Module**: 100%
- **Keyboard Module**: 100%
- **Parser Module**: 95%
- **API Integration**: 90%
- **Web App JavaScript**: 85%

## 🔒 Security Features

### Bot Security

- **HMAC Request Signing** - All web app requests are signed
- **Rate Limiting** - Protection against abuse
- **Input Validation** - Comprehensive input sanitization
- **Secure Headers** - Security headers for web responses
- **Token Validation** - Bot token format validation

### Web App Security

- **CORS Configuration** - Proper cross-origin resource sharing
- **Content Security Policy** - XSS protection
- **Input Sanitization** - Client-side validation
- **Secure Storage** - Local storage with expiration

## 📊 Monitoring & Logging

### Logs

```bash
# View bot logs
sudo journalctl -u bakery-bot -f

# View specific logs
sudo journalctl -u bakery-bot --since "1 hour ago"
```

### Health Checks

```bash
# Check bot status
sudo systemctl status bakery-bot

# Check API health
curl -I https://yourdomain.com/bot-app/api/products

# Check MODX cache
curl -s https://yourdomain.com/bot-app/api/all | jq '.metadata'
```

## 🔧 Configuration

### Bot Configuration

The bot uses a secure configuration system with validation:

```python
from bot.config import config

# Access configuration
bot_token = config.BOT_TOKEN
admin_chat_id = config.ADMIN_CHAT_ID
```

### MODX API Integration

The bot integrates with MODX CMS for product data:

```python
# MODX API endpoints
MODX_API_BASE_URL = "https://your-cms-domain.com/api"
MODX_API_TIMEOUT = 10
```

## 🎯 Key Features

### Customer Data Persistence

- **Auto-save** customer information between orders
- **1-year storage** with automatic expiration
- **Privacy-focused** - data stored locally only
- **Form pre-population** for returning customers

### Order Management

- **Real-time processing** with async architecture
- **Email notifications** to admin and customer
- **Order tracking** with unique order numbers
- **Cart persistence** across sessions

### Performance Optimizations

- **uvloop** for improved async performance
- **MODX API caching** for faster responses
- **Lazy loading** for images and content
- **Service worker** for offline functionality

## 🐛 Troubleshooting

### Common Issues

#### Bot Not Starting

```bash
# Check logs
sudo journalctl -u bakery-bot -n 50

# Check configuration
head -5 /path/to/env.production

# Restart service
sudo systemctl restart bakery-bot
```

#### Web App Not Loading

```bash
# Check Nginx
sudo systemctl status nginx

# Check port 8080
sudo ss -tlnp | grep 8080

# Restart Nginx
sudo systemctl restart nginx
```

#### Python Cache Issues

```bash
# Clear Python cache
find . -type d -name __pycache__ -exec rm -rf {} + 2>/dev/null
find . -name '*.pyc' -delete 2>/dev/null
sudo systemctl restart bakery-bot
```

## 📚 Documentation

- **[Documentation Index](docs/README.md)** - Complete documentation overview
- **[Deployment Guides](docs/deployment/)** - VPS setup, GitHub Actions, quick deploy
- **[Security Documentation](docs/security/)** - Security policy, implementation, and vulnerabilities
- **[Feature Documentation](docs/features/)** - Customer data, UI improvements
- **[Development Guides](docs/development/)** - Git workflow, optimization, parser, architecture
- **[Test Suite](tests/README.md)** - Testing documentation

## 🤝 Contributing

1. Fork the repository
2. Create a feature branch
3. Make your changes
4. Add tests for new functionality
5. Run the test suite
6. Submit a pull request

### Development Setup

```bash
# Install development dependencies
pip install -r requirements.txt

# Run tests
python tests/run_tests.py

# Run linting
flake8 bot/ --max-line-length=120
```

## 📄 License

This project is licensed under the MIT License - see the [LICENSE](LICENSE) file for details.

## 🆘 Support

### Getting Help

- **Issues**: [GitHub Issues](https://github.com/maxchamiec/BakeryMiniAppServer/issues)
- **Documentation**: Check the guides in the repository
- **Logs**: Always check logs first for error details

### Useful Links

- **Live Demo**: [https://yourdomain.com/bot-app/](https://yourdomain.com/bot-app/)
- **Telegram Bot**: @your_bot
- **Main Website**: [https://your-cms-domain.com/](https://your-cms-domain.com/)
- **GitHub Repository**: [https://github.com/yourusername/BakeryMiniAppServer](https://github.com/yourusername/BakeryMiniAppServer)

## 🎉 Acknowledgments

- **aiogram** - Telegram Bot API framework
- **aiohttp** - Async HTTP client/server
- **MODX CMS** - Content management system
- **Telegram Web Apps** - Web app integration

---

**Status**: ✅ Production Ready  
**Version**: 1.3.113  
**Last Updated**: January 2025
