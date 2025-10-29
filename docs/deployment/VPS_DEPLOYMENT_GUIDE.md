# 🚀 VPS Deployment Guide

## 📋 Table of Contents

1. [Overview](#overview)
2. [Prerequisites](#prerequisites)
3. [VPS Setup](#vps-setup)
4. [Application Deployment](#application-deployment)
5. [Nginx and HTTPS Setup](#nginx-and-https-setup)
6. [Troubleshooting](#troubleshooting)

---

## 🎯 Overview

This project can be deployed on any VPS with Ubuntu 22.04+ and domain name.

### 🏗️ Architecture:

```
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

---

## 🔧 Prerequisites

### VPS Requirements:
- **OS:** Ubuntu 22.04 (Jammy) or newer
- **RAM:** 1 GB minimum
- **vCPU:** 1 minimum
- **Domain:** Your domain name

### Local Machine:
- SSH key (`~/.ssh/id_rsa`)
- Git
- Python 3.10+

---

## 🛠️ VPS Setup

### 1. SSH Access

#### On Local Machine:

```bash
# Create SSH key (if not exists)
ssh-keygen -t rsa -b 4096 -C "your-app@yourdomain"

# Copy public key
cat ~/.ssh/id_rsa.pub
```

#### In VPS Console:

1. Add your SSH key to authorized_keys
2. Configure SSH access
3. Test connection

### 2. Connect to VPS

```bash
# Configure SSH config
nano ~/.ssh/config
```

Add:

```
Host your-vps
    HostName YOUR_VPS_IP
    User ubuntu
    Port 22
    IdentityFile ~/.ssh/id_rsa
```

Connect:

```bash
ssh your-vps
```

### 3. Install Dependencies

```bash
# Update system
sudo apt update && sudo apt upgrade -y

# Install Python and pip
sudo apt install python3 python3-pip python3-venv git nginx certbot python3-certbot-nginx jq -y

# Install additional tools
sudo apt install curl wget htop nano -y
```

---

## 🚀 Application Deployment

### 1. Clone Repository

```bash
# On VPS
cd ~
git clone https://github.com/yourusername/BakeryMiniAppServer.git
cd BakeryMiniAppServer
```

### 2. Create Virtual Environment

```bash
# Create venv
python3 -m venv venv

# Activate venv
source venv/bin/activate

# Install dependencies
pip install -r requirements.txt
```

### 3. Configure Environment Variables

```bash
# Copy example to production
cp env.example .env

# Edit .env
nano .env
```

**Important Variables:**

```env
ENVIRONMENT=production
BOT_TOKEN=YOUR_BOT_TOKEN
BASE_WEBAPP_URL=https://yourdomain.com/bot-app/
ADMIN_CHAT_ID=YOUR_CHAT_ID
ADMIN_EMAIL=your@email.com
ADMIN_EMAIL_PASSWORD=your_app_password
SMTP_SERVER=smtp.gmail.com
SMTP_PORT=587
ENABLE_EMAIL_NOTIFICATIONS=true
ENABLE_ORDER_COUNTER=true
MODX_API_BASE_URL=https://your-cms-domain.com/api
```

### 4. Configure systemd Service

```bash
# Create service
sudo nano /etc/systemd/system/bakery-bot.service
```

Content:

```ini
[Unit]
Description=Bakery Bot Service
After=network.target

[Service]
Type=simple
User=ubuntu
WorkingDirectory=/home/ubuntu/BakeryMiniAppServer
Environment=PATH=/home/ubuntu/BakeryMiniAppServer/venv/bin
ExecStart=/home/ubuntu/BakeryMiniAppServer/venv/bin/python3 start_bot.py
Restart=always

[Install]
WantedBy=multi-user.target
```

Enable service:

```bash
sudo systemctl daemon-reload
sudo systemctl enable bakery-bot
sudo systemctl start bakery-bot
sudo systemctl status bakery-bot
```

---

## 🔒 Nginx and HTTPS Setup

### 1. DNS Configuration

In your domain provider:

1. Add **A-record**:
   - **Name:** yourdomain.com
   - **Type:** A
   - **Record:** YOUR_VPS_IP
   - **TTL:** 3600

### 2. Nginx Configuration

```bash
# Create configuration
sudo nano /etc/nginx/sites-available/bakery-bot
```

Content:

```nginx
server {
    listen 80;
    server_name yourdomain.com;

    # For Let's Encrypt ACME challenge
    location /.well-known/acme-challenge/ {
        root /var/www/letsencrypt;
        try_files $uri =404;
    }

    # Redirect to HTTPS
    location / {
        return 301 https://$host$request_uri;
    }
}

server {
    listen 443 ssl;
    server_name yourdomain.com;
    
    # SSL certificates (will be created by Certbot)
    ssl_certificate /etc/letsencrypt/live/yourdomain.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/yourdomain.com/privkey.pem;

    # Proxy to Python bot
    location /bot-app/ {
        proxy_pass http://127.0.0.1:8080/bot-app/;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

Activate configuration:

```bash
sudo ln -s /etc/nginx/sites-available/bakery-bot /etc/nginx/sites-enabled/
sudo nginx -t
sudo systemctl reload nginx
```

### 3. Get SSL Certificate

```bash
# Create directory for ACME challenge
sudo mkdir -p /var/www/letsencrypt

# Get certificate
sudo certbot --nginx -d yourdomain.com
```

---

## 🐛 Troubleshooting

### Problem 1: Telegram API Timeout

**Symptoms:**
- `HTTP Client says - Request timeout error`
- Messages not sending
- Bot hangs

**Solution:**
```bash
# Disable IPv6
sudo sysctl -w net.ipv6.conf.all.disable_ipv6=1
sudo sysctl -w net.ipv6.conf.default.disable_ipv6=1

# Restart bot
sudo systemctl restart bakery-bot
```

### Problem 2: Web App Not Loading

**Symptoms:**
- Browser shows errors
- WebApp not loading

**Solution:**
```bash
# Check Nginx
sudo systemctl status nginx

# Check port 8080
sudo ss -tlnp | grep 8080

# Restart Nginx
sudo systemctl restart nginx
```

### Problem 3: Bot Not Starting

**Symptoms:**
- Bot service fails to start
- Configuration errors

**Solution:**
```bash
# Check logs
sudo journalctl -u bakery-bot -n 50

# Check configuration
head -5 .env

# Restart service
sudo systemctl restart bakery-bot
```

---

## 📊 Monitoring

### Bot Logs:

```bash
# View logs in real-time
sudo journalctl -u bakery-bot -f

# Last 100 lines
sudo journalctl -u bakery-bot | tail -100

# Search for errors
sudo journalctl -u bakery-bot | grep -i error
```

### Bot Status:

```bash
sudo systemctl status bakery-bot
```

### Nginx Logs:

```bash
# Access logs
sudo tail -f /var/log/nginx/access.log

# Error logs
sudo tail -f /var/log/nginx/error.log
```

### Port Check:

```bash
sudo ss -tlnp | grep 8080
```

---

## 🎊 Final Configuration

### ✅ What Should Work:

- **VPS Server:** Your VPS with Ubuntu 22.04+
- **SSH Access:** Configured via key
- **Bot:** Running via systemd (auto-start)
- **API Server:** Running on port 8080
- **MODX Cache:** Loading successfully
- **Nginx:** Proxying requests with HTTPS
- **SSL Certificate:** Let's Encrypt
- **Domain:** yourdomain.com → YOUR_VPS_IP
- **Web Application:** https://yourdomain.com/bot-app/
- **API:** Serving data
- **Orders:** Processed successfully
- **Email:** Sending notifications
- **Telegram:** Working properly

---

## 🔗 Useful Links

- **Web Application:** https://yourdomain.com/bot-app/
- **Telegram Bot:** @your_bot
- **Main Website:** https://your-cms-domain.com/
- **GitHub:** https://github.com/yourusername/BakeryMiniAppServer

---

**Created:** January 2025  
**Version:** 1.0  
**Status:** ✅ Demo Ready
