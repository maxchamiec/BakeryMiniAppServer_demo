# 🤖 Complete Parser Guide

## 📋 Table of Contents

1. [Overview](#overview)
2. [Setup Options](#setup-options)
3. [Automatic Parsing System](#automatic-parsing-system)
4. [Fallback Configuration](#fallback-configuration)
5. [Monitoring & Troubleshooting](#monitoring--troubleshooting)
6. [Migration Guide](#migration-guide)

---

## 🎯 Overview

This guide covers all aspects of the parser system:
- **Setup**: How to configure automatic parsing
- **Management**: How to control the parsing system
- **Fallback**: How to use parser as data source fallback
- **Monitoring**: How to track system status

### 📁 System Files

- `parser_job.py` - Main automatic parsing script
- `manage_parser.sh` - Management script for regular server
- `bakery-parser.service` - Systemd service for Linux
- `data/parser_job_control.json` - State management file
- `data/products_scraped.json` - Parsed products data

---

## ⚙️ Setup Options

### Option 1: Heroku Scheduler (Recommended)

1. **Install Heroku Scheduler:**
   ```bash
   heroku addons:create scheduler:standard
   ```

2. **Configure task in web interface:**
   - Go to https://dashboard.heroku.com/apps/bakery-mini-app-server/resources
   - Find "Heroku Scheduler" and click "Open Dashboard"
   - Click "Add Job"
   - Command: `python run_parser.py`
   - Frequency: "Every hour at 0 minutes past the hour"
   - Click "Save Job"

### Option 2: Worker Process

1. **Start worker process:**
   ```bash
   heroku ps:scale worker=1
   ```

2. **Check status:**
   ```bash
   heroku ps
   ```

3. **View worker logs:**
   ```bash
   heroku logs --tail --dyno worker
   ```

### Option 3: VPS Systemd Service

1. **Install systemd service:**
   ```bash
   ./manage_parser.sh install
   ```

2. **Start service:**
   ```bash
   ./manage_parser.sh start
   ```

3. **Enable auto-start:**
   ```bash
   ./manage_parser.sh enable
   ```

4. **Enable automatic parsing:**
   ```bash
   ./manage_parser.sh parsing-on
   ```

---

## 🤖 Automatic Parsing System

### Quick Start

#### 1. Testing (without service)

```bash
# Show status
python3 parser_job.py status

# Enable automatic parsing
python3 parser_job.py enable

# Run once
python3 parser_job.py run-once

# Disable automatic parsing
python3 parser_job.py disable
```

#### 2. Installation on regular server

```bash
# Install systemd service
./manage_parser.sh install

# Start service
./manage_parser.sh start

# Enable auto-start
./manage_parser.sh enable

# Enable automatic parsing
./manage_parser.sh parsing-on
```

### Management Commands

#### Basic Commands

| Command | Description |
|---------|-------------|
| `python3 parser_job.py start` | Start automatic parsing |
| `python3 parser_job.py enable` | Enable automatic parsing |
| `python3 parser_job.py disable` | Disable automatic parsing |
| `python3 parser_job.py status` | Show system status |
| `python3 parser_job.py run-once` | Run parsing once |

#### Service Management (Linux)

| Command | Description |
|---------|-------------|
| `./manage_parser.sh install` | Install systemd service |
| `./manage_parser.sh start` | Start service |
| `./manage_parser.sh stop` | Stop service |
| `./manage_parser.sh restart` | Restart service |
| `./manage_parser.sh enable` | Enable auto-start |
| `./manage_parser.sh disable` | Disable auto-start |
| `./manage_parser.sh parsing-on` | Enable automatic parsing |
| `./manage_parser.sh parsing-off` | Disable automatic parsing |
| `./manage_parser.sh status` | Show status |
| `./manage_parser.sh logs` | Show logs |

### Configuration

#### Parsing Interval

By default, parsing runs every 3 minutes. To change the interval, edit the `PARSER_INTERVAL` variable in `parser_job.py`:

```python
# Interval between runs (in seconds) - 3 minutes
PARSER_INTERVAL = 3 * 60  # 180 seconds
```

#### File Paths

In `bakery-parser.service` file, update paths:

```ini
WorkingDirectory=/path/to/BakeryMiniAppServer
ExecStart=/usr/bin/python3 /path/to/BakeryMiniAppServer/parser_job.py start
Environment=PYTHONPATH=/path/to/BakeryMiniAppServer
```

---

## 🔄 Fallback Configuration

### How to Enable Parser as Fallback

If MODX API is unavailable, you can enable the parser as a backup data source.

#### 1. In `bot/api_server.py`:

**In `setup_api_server()` function:**
```python
# Uncomment this line:
await load_products_data_for_api()
```

**In `get_products_for_webapp()` function:**
```python
# Uncomment the entire FALLBACK block:
await load_products_data_for_api()
if products_data:
    if category_key:
        products_in_category = products_data.get(category_key, [])
        if products_in_category:
            return web.json_response(products_in_category, headers={
                'Cache-Control': 'no-cache, no-store, must-revalidate',
                'Pragma': 'no-cache',
                'Expires': '0'
            })
    else:
        return web.json_response(products_data, headers={
            'Cache-Control': 'no-cache, no-store, must-revalidate',
            'Pragma': 'no-cache',
            'Expires': '0'
        })
```

**In `get_categories_for_webapp()` function:**
```python
# Uncomment the entire FALLBACK block:
await load_products_data_for_api()
if products_data:
    categories_list = []
    for key, products in products_data.items():
        if products: # Make sure category has products
            # Take first image from first product in category as category image
            category_image = products[0].get('image_url', '')
            categories_list.append({
                "key": key,
                "name": products[0].get('category_name', key), # Use category name from first product
                "image": category_image
            })
    return web.json_response(categories_list, headers={
        'Cache-Control': 'no-cache, no-store, must-revalidate',
        'Pragma': 'no-cache',
        'Expires': '0'
    })
```

#### 2. Ensure `data/products_scraped.json` exists:

```bash
# Run parser to create file
python parser_job.py

# Or copy existing file
cp data/products_scraped.json.backup data/products_scraped.json
```

#### 3. Logic flow:

1. **First** tries to load data from MODX API
2. **If MODX API unavailable** - loads data from parser (JSON file)
3. **If parser also unavailable** - returns error

#### 4. Benefits of this approach:

- ✅ **Reliability** - if MODX API goes down, parser continues working
- ✅ **Flexibility** - can switch between data sources
- ✅ **Compatibility** - old parser code is preserved
- ✅ **Simplicity** - just uncomment a few lines

#### 5. Monitoring:

```python
# In logs you'll see which data source is used:
# "API: Loaded X products from MODX API" - using MODX API
# "API: Product data successfully loaded from data/products_scraped.json" - using parser
```

### Production Configuration Options:

#### Option 1: MODX API only (recommended)
```python
# Keep commented
# await load_products_data_for_api()
```

#### Option 2: MODX API + parser as fallback
```python
# Uncomment to enable fallback
await load_products_data_for_api()
```

#### Option 3: Parser only (for testing)
```python
# Comment out MODX API calls and uncomment parser
```

---

## 📈 Monitoring & Troubleshooting

### System Status

```bash
python3 parser_job.py status
```

Shows:
- Whether automatic parsing is enabled
- Number of runs
- Time of last run
- Time of next run
- Last successful run
- Last error

### Logs

```bash
# Systemd service logs
./manage_parser.sh logs

# Or directly
sudo journalctl -u bakery-parser -f
```

### Heroku Logs

```bash
# All logs
heroku logs --tail

# Parser logs only
heroku logs --tail | grep -i parser

# Worker process logs
heroku logs --tail --dyno worker
```

### Data Files Check

```bash
# Check data file size
heroku run "ls -la data/"

# View file contents
heroku run "head -20 data/products_scraped.json"
```

### Manual Parser Run

```bash
# Run parser manually
heroku run python run_parser.py

# Or through scheduler
heroku run python scheduler.py --once
```

### Troubleshooting

#### Service won't start

```bash
# Check status
systemctl status bakery-parser

# Check logs
journalctl -u bakery-parser -n 50

# Restart
./manage_parser.sh restart
```

#### Parsing not working

```bash
# Check parsing status
python3 parser_job.py status

# Run manually
python3 parser_job.py run-once

# Enable automatic parsing
python3 parser_job.py enable
```

#### Control file corrupted

```bash
# Remove control file (will be recreated)
rm data/parser_job_control.json

# Restart service
./manage_parser.sh restart
```

#### Parser not starting

1. Check logs: `heroku logs --tail`
2. Ensure all dependencies are installed
3. Check drazhin.by site availability

#### Worker process crashing

1. Check worker logs: `heroku logs --tail --dyno worker`
2. Restart worker: `heroku restart worker`

#### Data file not updating

1. Check data folder permissions
2. Ensure parser completes successfully
3. Check file size: `heroku run "ls -la data/"`

---

## 🚀 Migration Guide

### From Heroku to VPS

#### 1. Preparation

```bash
# Copy files to new server
scp parser_job.py user@server:/path/to/BakeryMiniAppServer/
scp manage_parser.sh user@server:/path/to/BakeryMiniAppServer/
scp bakery-parser.service user@server:/path/to/BakeryMiniAppServer/
```

#### 2. Installation

```bash
# On new server
cd /path/to/BakeryMiniAppServer
chmod +x manage_parser.sh
./manage_parser.sh install
```

#### 3. Start

```bash
# Start service
./manage_parser.sh start

# Enable auto-start
./manage_parser.sh enable

# Enable automatic parsing
./manage_parser.sh parsing-on
```

#### 4. Disable Heroku Scheduler

In Heroku, disable the old scheduler since parsing will now work on the new server.

---

## 🛡️ Security

### Resource Limits

Service is configured with limits:
- Memory: 512MB
- CPU: 50%

### Access Rights

Service runs as `www-data` user with minimal privileges.

---

## ✅ Benefits of New System

1. **Reliability** - Doesn't sleep like Heroku
2. **Control** - Can enable/disable at any time
3. **Monitoring** - Detailed logs and status
4. **Flexibility** - Easy to change interval
5. **Performance** - Works on regular server
6. **Security** - Resource limits

---

## 🔄 Automatic Updates

The system automatically:
- Updates `data/products_scraped.json` file
- Logs all operations
- Tracks errors
- Schedules next runs
- Saves statistics

---

## 📋 Important Notes

1. **Data Format** - Parser and MODX API return data in different formats
2. **Performance** - Parser loads all data into memory on startup
3. **Freshness** - Parser data needs manual updates
4. **File Size** - JSON file can be large

---

## 🚨 Quick Commands

```bash
# Full status
heroku ps && echo "---" && heroku logs --tail -n 10

# Check data file
heroku run "wc -l data/products_scraped.json"

# Restart all processes
heroku restart
```

---

**Last Updated**: January 2025  
**Version**: 1.0  
**Maintainer**: Development Team
