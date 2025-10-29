# 🚀 Complete Deployment Guide

## 📋 Table of Contents

1. [Quick Deployment](#quick-deployment)
2. [Automatic GitHub Deployment](#automatic-github-deployment)
3. [Manual Deployment](#manual-deployment)
4. [Application Restart Guide](#application-restart-guide)
5. [Monitoring & Troubleshooting](#monitoring--troubleshooting)
6. [Best Practices](#best-practices)

---

## ⚡ Quick Deployment

### Key Information

**VPS Server (A1 Cloud Flex):**
```
IP: 178.163.244.86
Port: 13011
Domain: miniapp.drazhin.by
SSH: ssh -i ~/.ssh/id_rsa -p 13011 ubuntu@178.163.244.86
Directory: /home/ubuntu/BakeryMiniAppServer
```

**Current Branch:**
```
main
```

**Repository Status:**
```
Type: Private Repository
Access: SSH Key Authentication
GitHub: git@github.com:maxchamiec/BakeryMiniAppServer.git
```

### Most Common Scenario: Fixed bug → deploy to server

```bash
# 1️⃣ Create commit locally (on Mac)
cd /Users/Maksim_Chamiec/BakeryMiniAppServer
git add .
git commit -m "🔧 Fix bug description"

# 2️⃣ Push to GitHub
git push origin main

# 3️⃣ Deploy from local Git to VPS (one command)
ssh -i ~/.ssh/id_rsa -p 13011 ubuntu@178.163.244.86 "\
  cd /home/ubuntu/BakeryMiniAppServer && \
  git pull origin main && \
  sudo systemctl restart bakery-bot"

# 4️⃣ Check that everything works
ssh -i ~/.ssh/id_rsa -p 13011 ubuntu@178.163.244.86 "sudo journalctl -u bakery-bot -n 20 --no-pager"
```

**Done!** 🎉

### ⚠️ **IMPORTANT: Never Copy Project Files**

**❌ NEVER DO THIS:**
```bash
# DON'T copy project files directly
scp -i ~/.ssh/id_rsa bot/main.py ubuntu@178.163.244.86:/home/ubuntu/BakeryMiniAppServer/bot/main.py
```

**✅ ALWAYS USE GIT DEPLOYMENT:**
```bash
# Use Git deployment for all project files
git push origin branch_name
ssh -i ~/.ssh/id_rsa ubuntu@178.163.244.86 "cd /home/ubuntu/BakeryMiniAppServer && git pull origin branch_name"
```

**Exception: Configuration files only**
```bash
# ONLY for config files like env.production, nginx configs
scp -i ~/.ssh/id_rsa env.production ubuntu@178.163.244.86:/home/ubuntu/BakeryMiniAppServer/env.production
```

### Deploy Single File (for urgent fixes)

**⚠️ DEPRECATED: Use Git deployment instead**

For urgent fixes, still use Git deployment:

```bash
# 1️⃣ Create commit 
git add bot/main.py
git commit -m "🚨 Urgent fix: description"

# 2️⃣ Push to GitHub
git push origin webApp_APIclearing231025

# 3️⃣ Deploy from local Git
ssh -i ~/.ssh/id_rsa ubuntu@178.163.244.86 "\
  cd /home/ubuntu/BakeryMiniAppServer && \
  git pull origin webApp_APIclearing231025 && \
  sudo systemctl restart bakery-bot"

  # 4 Restart bot
ssh -i ~/.ssh/id_rsa ubuntu@178.163.244.86 "sudo systemctl restart bakery-bot"
```

**Why Git deployment is better:**
- ✅ Maintains version history
- ✅ Enables rollback capability
- ✅ Ensures consistency between local and server
- ✅ Prevents file corruption
- ✅ Allows team collaboration

### Deploy with Cache Cleanup

If changes don't work after deploy (Python uses old cache):

```bash
ssh -i ~/.ssh/id_rsa ubuntu@178.163.244.86 "\
  cd /home/ubuntu/BakeryMiniAppServer && \
  git pull origin WebApp_bugFixing021025 && \
  find . -type d -name __pycache__ -exec rm -rf {} + 2>/dev/null; \
  find . -name '*.pyc' -delete 2>/dev/null; \
  sudo systemctl restart bakery-bot && \
  sleep 8 && \
  sudo journalctl -u bakery-bot -n 20 --no-pager"
```

### Restore env.production

If bot doesn't start after `git pull` (error "Invalid BOT_TOKEN"):

```bash
# 1️⃣ Copy correct env.production to VPS
scp -i ~/.ssh/id_rsa env.production ubuntu@178.163.244.86:/home/ubuntu/BakeryMiniAppServer/env.production

# 2️⃣ Restart bot
ssh -i ~/.ssh/id_rsa ubuntu@178.163.244.86 "sudo systemctl restart bakery-bot"
```

---

## 🔄 Application Restart Guide

### ⚠️ **IMPORTANT: Order Counter Protection**

The application now includes **robust protection** for the order counter during restarts:

- **✅ Graceful shutdown mechanism** implemented
- **✅ Systemd timeout increased** to 60 seconds  
- **✅ Order counter file protection** from Git conflicts
- **✅ Signal handling** for SIGTERM/SIGINT
- **✅ Asyncio task cancellation** on shutdown

### Quick Restart (Safe)

```bash
# Standard restart with graceful shutdown
ssh bakery-vps "sudo systemctl restart bakery-bot"

# Verify graceful shutdown worked
ssh bakery-vps "sudo journalctl -u bakery-bot --since '2 minutes ago' | grep -E 'shutdown|SIGTERM'"

# Check order counter is preserved
ssh bakery-vps "cat /home/ubuntu/BakeryMiniAppServer/data/order_counter.json"
```

### 📖 **Detailed Guide**

For comprehensive restart procedures, troubleshooting, and best practices, see:

**[📋 Application Restart Guide](APPLICATION_RESTART_GUIDE.md)**

This guide covers:
- Graceful shutdown mechanism details
- Order counter protection implementation
- Systemd configuration changes
- Safe restart procedures
- Troubleshooting common issues
- Emergency procedures

---

## 🔄 Automatic GitHub Deployment

### Overview

Automatic deployment allows updating the application on VPS with every push to GitHub.

**Process:**
```
Git Push → GitHub → GitHub Actions → SSH → VPS → Deploy
```

### GitHub SSH Setup

#### 1. Create Deploy Key

On local machine:

```bash
# Create separate key for deployment
ssh-keygen -t rsa -b 4096 -C "github-deploy@bakery" -f ~/.ssh/github_deploy_bakery

# Copy public key
cat ~/.ssh/github_deploy_bakery.pub
```

#### 2. Add Key to VPS

On VPS:

```bash
# Add public key to authorized_keys
echo "ssh-rsa YOUR_DEPLOY_KEY github-deploy@bakery" >> ~/.ssh/authorized_keys

# Check permissions
chmod 600 ~/.ssh/authorized_keys
chmod 700 ~/.ssh
```

#### 3. Add Key to GitHub Secrets

1. Go to **GitHub → Settings → Secrets and variables → Actions**
2. Click **New repository secret**
3. Add secrets:
   - **Name:** `VPS_SSH_KEY`
   - **Value:** Content of `~/.ssh/github_deploy_bakery` (private key)
   
   - **Name:** `VPS_HOST`
   - **Value:** `178.163.244.86`
   
   - **Name:** `VPS_USER`
   - **Value:** `ubuntu`

### Create Deploy Script

#### On VPS create script:

```bash
nano ~/BakeryMiniAppServer/deploy_from_github.sh
```

Content:

```bash
#!/bin/bash

# Deploy script for Bakery Bot on A1 Cloud Flex VPS
# This script pulls latest changes from GitHub and restarts the bot

set -e

echo "🚀 Starting deployment from GitHub..."

# Navigate to project directory
cd /home/ubuntu/BakeryMiniAppServer

# Pull latest changes
echo "📥 Pulling latest changes from GitHub..."
git pull origin main

# Update dependencies if requirements.txt changed
if git diff HEAD@{1} HEAD --name-only | grep requirements.txt; then
    echo "📦 Updating dependencies..."
    source venv/bin/activate
    pip install -r requirements.txt
    deactivate
fi

# Restart bot
echo "🔄 Restarting bot service..."
sudo systemctl restart bakery-bot

# Check status
echo "✅ Checking bot status..."
sleep 3
sudo systemctl status bakery-bot --no-pager

# Show recent logs
echo "📋 Recent logs:"
sudo journalctl -u bakery-bot | tail -20

echo "🎉 Deployment completed successfully!"
```

Make executable:

```bash
chmod +x ~/BakeryMiniAppServer/deploy_from_github.sh
```

#### Setup sudo without password for deployment:

```bash
# Add sudo rule
echo "ubuntu ALL=(ALL) NOPASSWD: /bin/systemctl restart bakery-bot, /bin/systemctl status bakery-bot, /usr/bin/journalctl -u bakery-bot" | sudo tee /etc/sudoers.d/bakery-deploy
sudo chmod 440 /etc/sudoers.d/bakery-deploy
```

### Configure GitHub Actions

#### Create workflow file:

```bash
# On local machine
mkdir -p .github/workflows
nano .github/workflows/deploy.yml
```

Content:

```yaml
name: Deploy to A1 Cloud Flex VPS

on:
  push:
    branches:
      - main
      - WebApp_relocation290925
  workflow_dispatch:

jobs:
  deploy:
    runs-on: ubuntu-latest
    
    steps:
    - name: 📥 Checkout code
      uses: actions/checkout@v3
    
    - name: 🔐 Setup SSH
      uses: webfactory/ssh-agent@v0.8.0
      with:
        ssh-private-key: ${{ secrets.VPS_SSH_KEY }}
    
    - name: 🚀 Deploy to VPS
      env:
        VPS_HOST: ${{ secrets.VPS_HOST }}
        VPS_USER: ${{ secrets.VPS_USER }}
      run: |
        ssh -o StrictHostKeyChecking=no $VPS_USER@$VPS_HOST << 'EOF'
          cd /home/ubuntu/BakeryMiniAppServer
          git pull origin main
          
          # Update dependencies if needed
          if git diff HEAD@{1} HEAD --name-only | grep requirements.txt; then
            source venv/bin/activate
            pip install -r requirements.txt
            deactivate
          fi
          
          # Restart bot
          sudo systemctl restart bakery-bot
          
          # Wait and check status
          sleep 5
          sudo systemctl status bakery-bot --no-pager || true
        EOF
    
    - name: ✅ Deployment complete
      run: echo "🎉 Deployment to VPS completed successfully!"
```

Commit and push:

```bash
git add .github/workflows/deploy.yml
git commit -m "Add GitHub Actions deployment workflow"
git push origin main
```

---

## 🛠️ Manual Deployment

### From local machine:

```bash
# Connect to VPS
ssh bakery-vps

# Navigate to project
cd ~/BakeryMiniAppServer

# Update code
git pull origin main

# Restart bot
sudo systemctl restart bakery-bot

# Check status
sudo systemctl status bakery-bot

# Check logs
sudo journalctl -u bakery-bot -f
```

### Via deploy script:

```bash
ssh bakery-vps "cd ~/BakeryMiniAppServer && ./deploy_from_github.sh"
```

### Bot Management Commands

#### Restart bot
```bash
ssh -i ~/.ssh/id_rsa ubuntu@178.163.244.86 "sudo systemctl restart bakery-bot"
```

#### Stop bot
```bash
ssh -i ~/.ssh/id_rsa ubuntu@178.163.244.86 "sudo systemctl stop bakery-bot"
```

#### Start bot
```bash
ssh -i ~/.ssh/id_rsa ubuntu@178.163.244.86 "sudo systemctl start bakery-bot"
```

#### Kill process on port 8080 (if bot won't start)
```bash
ssh -i ~/.ssh/id_rsa ubuntu@178.163.244.86 "sudo fuser -k 8080/tcp && sudo systemctl restart bakery-bot"
```

### Switching Branches on VPS

#### If you need to switch VPS to another branch

```bash
# Check current branch on VPS
ssh -i ~/.ssh/id_rsa ubuntu@178.163.244.86 "cd /home/ubuntu/BakeryMiniAppServer && git branch"

# Switch to needed branch
ssh -i ~/.ssh/id_rsa ubuntu@178.163.244.86 "\
  cd /home/ubuntu/BakeryMiniAppServer && \
  git fetch origin && \
  git checkout WebApp_bugFixing021025 && \
  git pull origin WebApp_bugFixing021025 && \
  sudo systemctl restart bakery-bot"
```

#### If branch doesn't exist on VPS (create new)

```bash
ssh -i ~/.ssh/id_rsa ubuntu@178.163.244.86 "\
  cd /home/ubuntu/BakeryMiniAppServer && \
  git fetch origin && \
  git checkout -b WebApp_newFeature origin/WebApp_newFeature && \
  sudo systemctl restart bakery-bot"
```

### Rollback Changes

#### Rollback VPS to previous version

```bash
# Rollback to last stable commit from GitHub
ssh -i ~/.ssh/id_rsa ubuntu@178.163.244.86 "\
  cd /home/ubuntu/BakeryMiniAppServer && \
  git fetch origin && \
  git reset --hard origin/WebApp_bugFixing021025 && \
  sudo systemctl restart bakery-bot"
```

#### Rollback to specific commit

```bash
# First find commit hash
ssh -i ~/.ssh/id_rsa ubuntu@178.163.244.86 "cd /home/ubuntu/BakeryMiniAppServer && git log --oneline -10"

# Rollback to needed commit (replace <commit-hash>)
ssh -i ~/.ssh/id_rsa ubuntu@178.163.244.86 "\
  cd /home/ubuntu/BakeryMiniAppServer && \
  git reset --hard <commit-hash> && \
  sudo systemctl restart bakery-bot"
```

---

## 📊 Monitoring & Troubleshooting

### View bot logs

```bash
# Last 50 lines
ssh -i ~/.ssh/id_rsa ubuntu@178.163.244.86 "sudo journalctl -u bakery-bot -n 50 --no-pager"

# Real-time logs (Ctrl+C to exit)
ssh -i ~/.ssh/id_rsa ubuntu@178.163.244.86 "sudo journalctl -u bakery-bot -f"

# Only errors
ssh -i ~/.ssh/id_rsa ubuntu@178.163.244.86 "sudo journalctl -u bakery-bot -n 100 --no-pager | grep -E 'ERROR|FAIL|Exception'"
```

### Check bot status

```bash
# Service status
ssh -i ~/.ssh/id_rsa ubuntu@178.163.244.86 "sudo systemctl status bakery-bot --no-pager"

# Check if API is working
ssh -i ~/.ssh/id_rsa ubuntu@178.163.244.86 "curl -s http://127.0.0.1:8080/bot-app/api/all | jq -c '{categories: (.categories | length), products: (.products | keys | length)}'"

# Check MODX cache version
ssh -i ~/.ssh/id_rsa ubuntu@178.163.244.86 "cat /home/ubuntu/BakeryMiniAppServer/data/modx_cache.json | jq -c '.metadata'"
```

### Common Problems

#### Problem: Bot doesn't restart (port 8080 occupied)

**Solution:**
```bash
ssh -i ~/.ssh/id_rsa ubuntu@178.163.244.86 "\
  sudo fuser -k 8080/tcp 2>/dev/null; \
  sudo systemctl restart bakery-bot"
```

#### Problem: Python cache doesn't update

**Solution:**
```bash
ssh -i ~/.ssh/id_rsa ubuntu@178.163.244.86 "\
  cd /home/ubuntu/BakeryMiniAppServer && \
  find . -type d -name __pycache__ -exec rm -rf {} + 2>/dev/null; \
  find . -name '*.pyc' -delete 2>/dev/null; \
  sudo systemctl restart bakery-bot"
```

#### Problem: "Invalid BOT_TOKEN format"

**Cause:** `env.production` was overwritten from Git.

**Solution:**
```bash
scp -i ~/.ssh/id_rsa env.production ubuntu@178.163.244.86:/home/ubuntu/BakeryMiniAppServer/env.production
ssh -i ~/.ssh/id_rsa ubuntu@178.163.244.86 "sudo systemctl restart bakery-bot"
```

#### Problem: "Your local changes would be overwritten"

**Solution:**
```bash
# Save local changes on VPS
ssh -i ~/.ssh/id_rsa ubuntu@178.163.244.86 "\
  cd /home/ubuntu/BakeryMiniAppServer && \
  git stash && \
  git pull origin WebApp_bugFixing021025 && \
  git stash pop && \
  sudo systemctl restart bakery-bot"
```

#### Problem: GitHub Actions can't connect

**Solution:**
```bash
# Check SSH key in GitHub Secrets
# Make sure public key is added to ~/.ssh/authorized_keys on VPS
cat ~/.ssh/authorized_keys
```

#### Problem: Permission denied on git pull

**Solution:**
```bash
# On VPS configure git
cd ~/BakeryMiniAppServer
git config --global --add safe.directory /home/ubuntu/BakeryMiniAppServer

# Or clone again
cd ~
rm -rf BakeryMiniAppServer
git clone https://github.com/maxchamiec/BakeryMiniAppServer.git
```

#### Problem: Bot doesn't restart after deploy

**Solution:**
```bash
# Check sudo permissions
sudo visudo -c

# Check sudoers file
sudo cat /etc/sudoers.d/bakery-deploy

# Check systemd service
sudo systemctl status bakery-bot
```

### Deployment Monitoring

#### GitHub Actions Logs:

1. Go to **GitHub → Actions**
2. Select latest workflow run
3. View logs for each step

#### VPS Check:

```bash
# Check last commit
cd ~/BakeryMiniAppServer
git log -1

# Check bot status
sudo systemctl status bakery-bot

# Check logs
sudo journalctl -u bakery-bot | tail -50
```

---

## 🎯 Best Practices

### Pre-Deployment Checklist

- [ ] Changes tested locally
- [ ] All files added (`git add`)
- [ ] Commit created with clear message
- [ ] Changes pushed to GitHub (`git push`)
- [ ] VPS updated via Git (`git pull` on server)
- [ ] Bot restarted (`systemctl restart`)
- [ ] **Graceful shutdown verified** (no SIGKILL)
- [ ] **Order counter preserved** (check counter file)
- [ ] Logs checked (no errors)
- [ ] Functionality tested (orders, buttons, API)

### ⚠️ **CRITICAL: Deployment Rules**

#### ✅ **ALWAYS USE GIT DEPLOYMENT:**
1. **Create commit locally** → `git commit`
2. **Push to GitHub** → `git push origin branch_name`
3. **Deploy from local Git** → `git pull origin branch_name` on server
4. **Restart service** → `sudo systemctl restart bakery-bot`

#### ❌ **NEVER COPY PROJECT FILES:**
- **Don't use `scp`** for bot files, Python files, or any project code
- **Don't copy** `bot/main.py`, `bot/api_server.py`, etc.
- **Exception**: Only configuration files like `env.production`, nginx configs

#### 🎯 **Why Git Deployment is Mandatory:**
- **Version Control**: Maintains complete history
- **Rollback Capability**: Can revert to any previous commit
- **Consistency**: Ensures server matches GitHub exactly
- **Team Collaboration**: Multiple developers can work safely
- **Audit Trail**: Complete record of all changes

### What NOT to Commit

#### ❌ NEVER add to Git:

- `env.production` — contains secret keys (BOT_TOKEN, passwords)
- `data/` — application data (cache, order counters)
- `venv/` — Python virtual environment
- `__pycache__/` and `*.pyc` — Python cache
- `telegram-webapp-mcp/` — MCP servers (local development only)
- `logs/` and `*.log` — logs

**These files are already in `.gitignore` and ignored automatically!** ✅

#### 🔒 **Order Counter Protection:**

The `data/order_counter.json` file is **protected** on the server:

```bash
# On server - protect from Git conflicts
git rm --cached data/order_counter.json
echo "data/order_counter.json" >> .git/info/exclude
```

This prevents:
- **Git merge conflicts** overwriting counter
- **Accidental commits** of counter data
- **Data loss** during deployments

### Standard Deployment Workflow

```bash
# 1. Local development
git checkout -b feature/new-feature
# ... make changes ...
git add .
git commit -m "Add new feature"

# 2. Testing
python3 start_bot.py  # Locally

# 3. Merge to main
git checkout main
git merge feature/new-feature

# 4. Push to GitHub
git push origin main

# 5. GitHub Actions automatically deploys to VPS

# 6. Check on VPS
ssh bakery-vps "sudo journalctl -u bakery-bot -f"
```

### Best Practices

1. **Test locally** before push
2. **Use branches** for experiments
3. **Make backups** before major changes
4. **Monitor logs** after deployment
5. **Check web application** after updates

---

## 📞 Useful Links

- **GitHub:** https://github.com/maxchamiec/BakeryMiniAppServer
- **WebApp:** https://miniapp.drazhin.by/bot-app/
- **Telegram Bot:** @drazhin_bot
- **VPS IP:** 178.163.244.86
- **Administrator:** maxvindsvalr@gmail.com

### 📚 Documentation

- **[🔄 Application Restart Guide](APPLICATION_RESTART_GUIDE.md)** - Safe restart procedures
- **[🚀 VPS Deployment Guide](VPS_A1_CLOUD_DEPLOYMENT_GUIDE.md)** - Server setup
- **[🔒 Security Guide](../security/SECURITY_IMPLEMENTATION_AND_VULNERABILITIES.md)** - Security implementation

---

**Last Updated**: October 28, 2025  
**Version**: 2.0  
**Status**: ✅ Ready for use

This comprehensive deployment guide covers all aspects of deploying the Bakery Mini App Server, from quick fixes to automated GitHub Actions deployment, with **robust order counter protection** during restarts.
