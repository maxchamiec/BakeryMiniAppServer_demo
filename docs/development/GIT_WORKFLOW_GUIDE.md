# 📚 Bakery Bot — Git and A1 Cloud VPS Deployment

## 🎯 Overview

This document describes the **workflow for the Bakery Bot project**: how to make changes, deploy to VPS, and work with branches.

---

## 🔑 Key Project Information

### Repository:
- **GitHub:** https://github.com/maxchamiec/BakeryMiniAppServer
- **Branches:**
  - `main` — stable production version
  - `WebApp_relocation290925` — main development branch
  - `WebApp_bugFixing021025` — current bugfix branch (01.10.2025)

### VPS Server (A1 Cloud Flex):
- **IP:** `178.163.244.86`
- **Domain:** `miniapp.drazhin.by`
- **SSH:** `ssh -i ~/.ssh/id_rsa ubuntu@178.163.244.86`
- **Project Directory:** `/home/ubuntu/BakeryMiniAppServer`
- **Bot Service:** `bakery-bot.service` (systemd)

### Important Paths:
- **Local (Mac):** `/Users/Maksim_Chamiec/BakeryMiniAppServer`
- **On VPS:** `/home/ubuntu/BakeryMiniAppServer`
- **Production Config:** `env.production` (DO NOT commit!)
- **SSH Key:** `~/.ssh/id_rsa`

---

## 📋 Table of Contents

1. [Quick Start](#quick-start)
2. [Deploy Changes to VPS](#deploy-changes-to-vps)
3. [Working with Branches](#working-with-branches)
4. [Revert Changes](#revert-changes)
5. [Monitoring and Logs](#monitoring-and-logs)
6. [Troubleshooting](#troubleshooting)

---

## 1. Quick Start

### 🚀 Typical Workflow (changes → deploy)

```bash
# 1️⃣ On local Mac: make code changes
# ... (editing files in Cursor) ...

# 2️⃣ Check what changed
cd /Users/Maksim_Chamiec/BakeryMiniAppServer
git status

# 3️⃣ Add files to commit
git add bot/main.py bot/api_server.py

# 4️⃣ Create commit
git commit -m "🔧 Fix bug in order processing"

# 5️⃣ Push to GitHub
git push origin WebApp_bugFixing021025

# 6️⃣ Deploy to VPS (update code and restart bot)
ssh -i ~/.ssh/id_rsa ubuntu@178.163.244.86 "\
  cd /home/ubuntu/BakeryMiniAppServer && \
  git pull origin WebApp_bugFixing021025 && \
  sudo systemctl restart bakery-bot"

# 7️⃣ Check that bot is working
ssh -i ~/.ssh/id_rsa ubuntu@178.163.244.86 "sudo journalctl -u bakery-bot -n 20 --no-pager"
```

**Done!** 🎉 Your changes are on VPS!

---

## 2. Deploy Changes to VPS

### ⚡ Quick Deploy (Git pull + restart)

**Most common scenario** — update code on VPS and restart bot:

```bash
ssh -i ~/.ssh/id_rsa ubuntu@178.163.244.86 "\
  cd /home/ubuntu/BakeryMiniAppServer && \
  git pull origin WebApp_bugFixing021025 && \
  sudo systemctl restart bakery-bot"
```

---

### 🔧 Deploy Single File (without Git, for urgent fixes)

If you need to quickly update only one file:

```bash
# 1. Скопировать файл на VPS
scp -i ~/.ssh/id_rsa bot/main.py ubuntu@178.163.244.86:/home/ubuntu/BakeryMiniAppServer/bot/main.py

# 2. Restart bot
ssh -i ~/.ssh/id_rsa ubuntu@178.163.244.86 "sudo systemctl restart bakery-bot"

# 3. Check status
ssh -i ~/.ssh/id_rsa ubuntu@178.163.244.86 "sudo systemctl status bakery-bot --no-pager"
```

---

### 🧹 Deploy with Python Cache Cleanup

If changes don't apply (Python uses old `.pyc` files):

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

---

### 🔄 Deploy with env.production Restoration

If `git pull` removed secret data from `env.production`:

```bash
# 1. Copy env.production to VPS
scp -i ~/.ssh/id_rsa env.production ubuntu@178.163.244.86:/home/ubuntu/BakeryMiniAppServer/env.production

# 2. Update code
ssh -i ~/.ssh/id_rsa ubuntu@178.163.244.86 "\
  cd /home/ubuntu/BakeryMiniAppServer && \
  git pull origin WebApp_bugFixing021025 && \
  sudo systemctl restart bakery-bot"
```

---

## 3. Working with Branches

### 📌 Which Branch to Use?

**Current Active Branches:**
- `WebApp_bugFixing021025` — **CURRENT** (bugfixes, 01.10.2025)
- `WebApp_relocation290925` — main development branch
- `main` — stable production version

**Rule:**
- 🔧 **For fixes** → use `WebApp_bugFixing021025`
- ✨ **For new features** → create new branch from `WebApp_relocation290925`
- ⚠️ **main** — only for stable releases (merge only after testing!)

---

### 🔀 Switching Between Branches

```bash
# On Mac: check current branch
cd /Users/Maksim_Chamiec/BakeryMiniAppServer
git branch

# Switch to another branch
git checkout WebApp_bugFixing021025

# Create new branch for new feature
git checkout -b WebApp_newFeature021025
```

---

### 📤 Push Branch to GitHub

```bash
# Push current branch to GitHub
git push origin WebApp_bugFixing021025

# Create new branch and push immediately
git checkout -b WebApp_newFeature021025
git push -u origin WebApp_newFeature021025
```

---

## 4. Deploy to VPS

### 🔧 Method 1: Manual Deploy (via Git pull)

**When to use:** For quick fixes, testing.

```bash
# 1. Connect to VPS
ssh -i ~/.ssh/id_rsa ubuntu@178.163.244.86

# 2. Navigate to project directory
cd /home/ubuntu/BakeryMiniAppServer

# 3. Update code from GitHub
git pull origin main

# 4. Restart bot
sudo systemctl restart bakery-bot

# 5. Check status
sudo systemctl status bakery-bot

# 6. View logs
sudo journalctl -u bakery-bot -n 50 --no-pager
```

---

### ⚡ Method 2: Single File Deploy (via SCP)

**When to use:** For quick update of single file without Git.

```bash
# Copy file to VPS
scp -i ~/.ssh/id_rsa bot/main.py ubuntu@178.163.244.86:/home/ubuntu/BakeryMiniAppServer/bot/main.py

# Restart bot
ssh -i ~/.ssh/id_rsa ubuntu@178.163.244.86 "sudo systemctl restart bakery-bot"

# Check status
ssh -i ~/.ssh/id_rsa ubuntu@178.163.244.86 "sudo systemctl status bakery-bot --no-pager"
```

---

### 🚀 Method 3: Full Deploy with Cache Cleanup

**When to use:** When changes don't apply due to Python cache.

```bash
# Everything in one command
ssh -i ~/.ssh/id_rsa ubuntu@178.163.244.86 "\
  cd /home/ubuntu/BakeryMiniAppServer && \
  git pull origin main && \
  find . -type d -name __pycache__ -exec rm -rf {} + 2>/dev/null; \
  find . -name '*.pyc' -delete 2>/dev/null; \
  sudo systemctl restart bakery-bot && \
  sleep 8 && \
  sudo journalctl -u bakery-bot -n 20 --no-pager"
```

---

### 🔄 Method 4: Deploy with env.production Restoration

**When to use:** When `git reset --hard` removed local changes in `env.production`.

```bash
# 1. Copy env.production to VPS
scp -i ~/.ssh/id_rsa env.production ubuntu@178.163.244.86:/home/ubuntu/BakeryMiniAppServer/env.production

# 2. Update code
ssh -i ~/.ssh/id_rsa ubuntu@178.163.244.86 "cd /home/ubuntu/BakeryMiniAppServer && git pull origin main"

# 3. Restart bot
ssh -i ~/.ssh/id_rsa ubuntu@178.163.244.86 "sudo systemctl restart bakery-bot"
```

---

## 5. Revert Changes

### ⏪ Undo Local Changes (uncommitted)

```bash
# Undo changes in specific file
git checkout -- bot/main.py

# Undo all local changes
git checkout -- .

# Remove untracked files
git clean -fd
```

---

### 🔙 Revert Last Commit (but keep changes in files)

```bash
# Revert last commit, changes remain in files
git reset --soft HEAD~1

# Revert last commit, changes remain in working directory (unstaged)
git reset HEAD~1

# Revert last commit, remove changes completely (⚠️ CAREFUL!)
git reset --hard HEAD~1
```

---

### 🔄 Revert Changes on VPS

```bash
# Revert to specific commit
ssh -i ~/.ssh/id_rsa ubuntu@178.163.244.86 "\
  cd /home/ubuntu/BakeryMiniAppServer && \
  git reset --hard <commit-hash> && \
  sudo systemctl restart bakery-bot"

# Revert to last commit from GitHub (removing local changes)
ssh -i ~/.ssh/id_rsa ubuntu@178.163.244.86 "\
  cd /home/ubuntu/BakeryMiniAppServer && \
  git fetch origin && \
  git reset --hard origin/main && \
  sudo systemctl restart bakery-bot"
```

---

## 6. Troubleshooting

### ❌ Problem: "Permission denied" on push

**Cause:** No access to GitHub.

**Solution:**
```bash
# Check that correct remote is used
git remote -v

# If using SSH, check keys
ssh -T git@github.com

# If using HTTPS, check credentials
git config credential.helper
```

---

### ❌ Problem: "Your local changes would be overwritten by merge"

**Cause:** Local changes conflict with remote.

**Solution:**
```bash
# Option 1: Save local changes and apply later
git stash
git pull origin main
git stash pop

# Option 2: Remove local changes
git reset --hard
git pull origin main
```

---

### ❌ Problem: Bot doesn't restart after deploy

**Cause:** Port 8080 is occupied by old process.

**Solution:**
```bash
# Kill process on port 8080 and restart
ssh -i ~/.ssh/id_rsa ubuntu@178.163.244.86 "\
  sudo fuser -k 8080/tcp 2>/dev/null; \
  sudo systemctl restart bakery-bot"
```

---

### ❌ Problem: Python cache doesn't update

**Cause:** Python uses old `.pyc` files.

**Solution:**
```bash
# Clear Python cache and restart
ssh -i ~/.ssh/id_rsa ubuntu@178.163.244.86 "\
  cd /home/ubuntu/BakeryMiniAppServer && \
  find . -type d -name __pycache__ -exec rm -rf {} + 2>/dev/null; \
  find . -name '*.pyc' -delete 2>/dev/null; \
  sudo systemctl restart bakery-bot"
```

---

### ❌ Problem: "Invalid BOT_TOKEN format" after git pull

**Cause:** `env.production` was overwritten from Git.

**Solution:**
```bash
# Copy correct env.production to VPS
scp -i ~/.ssh/id_rsa env.production ubuntu@178.163.244.86:/home/ubuntu/BakeryMiniAppServer/env.production

# Restart bot
ssh -i ~/.ssh/id_rsa ubuntu@178.163.244.86 "sudo systemctl restart bakery-bot"
```

---

## 🎯 Recommended Workflow

### For developing new features:

```bash
# 1. Create new branch
git checkout -b feature/my-new-feature

# 2. Make changes to files
# ... (editing code) ...

# 3. Check changes
git status
git diff

# 4. Add files and create commit
git add .
git commit -m "✨ Add new feature: my awesome feature"

# 5. Push to GitHub
git push origin feature/my-new-feature

# 6. Test on VPS (optional)
ssh -i ~/.ssh/id_rsa ubuntu@178.163.244.86 "\
  cd /home/ubuntu/BakeryMiniAppServer && \
  git fetch origin && \
  git checkout feature/my-new-feature && \
  git pull origin feature/my-new-feature && \
  sudo systemctl restart bakery-bot"

# 7. If everything works — merge to main
git checkout main
git merge feature/my-new-feature
git push origin main
```

---

### Для срочных исправлений (hotfix):

```bash
# 1. Убедиться, что вы на main
git checkout main
git pull origin main

# 2. Внести исправления
# ... (редактирование кода) ...

# 3. Быстрый коммит и push
git add .
git commit -m "🔥 Hotfix: critical bug fix"
git push origin main

# 4. Деплой на VPS
ssh -i ~/.ssh/id_rsa ubuntu@178.163.244.86 "\
  cd /home/ubuntu/BakeryMiniAppServer && \
  git pull origin main && \
  sudo systemctl restart bakery-bot"

# 5. Проверить логи
ssh -i ~/.ssh/id_rsa ubuntu@178.163.244.86 "sudo journalctl -u bakery-bot -n 30 --no-pager"
```

---

## 🚀 Быстрые команды деплоя

### Полный деплой (Git pull + restart)

```bash
ssh -i ~/.ssh/id_rsa ubuntu@178.163.244.86 "\
  cd /home/ubuntu/BakeryMiniAppServer && \
  git pull origin main && \
  sudo systemctl restart bakery-bot && \
  sleep 5 && \
  sudo systemctl status bakery-bot --no-pager"
```

---

### Деплой с очисткой кеша

```bash
ssh -i ~/.ssh/id_rsa ubuntu@178.163.244.86 "\
  cd /home/ubuntu/BakeryMiniAppServer && \
  git pull origin main && \
  find . -type d -name __pycache__ -exec rm -rf {} + 2>/dev/null; \
  sudo systemctl restart bakery-bot && \
  sleep 8 && \
  sudo journalctl -u bakery-bot -n 20 --no-pager"
```

---

### Деплой одного файла (без Git)

```bash
# Скопировать и перезапустить
scp -i ~/.ssh/id_rsa bot/main.py ubuntu@178.163.244.86:/home/ubuntu/BakeryMiniAppServer/bot/main.py && \
ssh -i ~/.ssh/id_rsa ubuntu@178.163.244.86 "sudo systemctl restart bakery-bot && sleep 5 && sudo systemctl status bakery-bot --no-pager"
```

---

## 🔍 Мониторинг и логи

### Просмотр логов

```bash
# Последние 50 строк логов
ssh -i ~/.ssh/id_rsa ubuntu@178.163.244.86 "sudo journalctl -u bakery-bot -n 50 --no-pager"

# Логи в реальном времени (Ctrl+C для выхода)
ssh -i ~/.ssh/id_rsa ubuntu@178.163.244.86 "sudo journalctl -u bakery-bot -f"

# Логи с фильтром (только ошибки)
ssh -i ~/.ssh/id_rsa ubuntu@178.163.244.86 "sudo journalctl -u bakery-bot -n 100 --no-pager | grep -E 'ERROR|FAIL|Exception'"

# Логи за конкретный период
ssh -i ~/.ssh/id_rsa ubuntu@178.163.244.86 "sudo journalctl -u bakery-bot --since '09:30:00' --no-pager"
```

---

### Проверка статуса бота

```bash
# Проверить, запущен ли бот
ssh -i ~/.ssh/id_rsa ubuntu@178.163.244.86 "sudo systemctl status bakery-bot --no-pager"

# Проверить, работает ли API
ssh -i ~/.ssh/id_rsa ubuntu@178.163.244.86 "curl -s http://127.0.0.1:8080/bot-app/api/all | jq -c '{categories_count: (.categories | length), products_count: (.products | keys | length)}'"

# Проверить версию кеша MODX
ssh -i ~/.ssh/id_rsa ubuntu@178.163.244.86 "cat /home/ubuntu/BakeryMiniAppServer/data/modx_cache.json | jq -c '.metadata'"
```

---

## 📁 Важные файлы и что НЕ нужно коммитить

### ✅ Коммитить в Git:

- `bot/` — код бота
- `requirements.txt` — зависимости Python
- `start_bot.py` — точка входа
- `scheduler_modx.py` — обновление кеша MODX
- `env.production.example` — пример конфигурации (БЕЗ секретов!)
- Документация (`.md` файлы)

### ❌ НЕ коммитить в Git (уже в `.gitignore`):

- `env.production` — содержит секретные ключи (BOT_TOKEN, пароли)
- `data/` — данные приложения (кеш, счётчики)
- `venv/` — виртуальное окружение Python
- `__pycache__/` — Python кеш
- `*.pyc` — скомпилированные Python файлы
- `telegram-webapp-mcp/` — MCP серверы (только для локальной разработки)
- `logs/` — логи приложения
- `*.log` — файлы логов

---

## 🔐 Безопасность

### ⚠️ НИКОГДА НЕ КОММИТЬТЕ:

- `BOT_TOKEN` — токен Telegram бота
- `ADMIN_EMAIL_PASSWORD` — пароль email
- `SECRET_KEY` — секретный ключ для HMAC
- Любые пароли, ключи API, токены доступа

### ✅ Вместо этого:

1. Храните секреты в `env.production` (который в `.gitignore`)
2. Создайте `env.production.example` с плейсхолдерами:
   ```env
   BOT_TOKEN=YOUR_BOT_TOKEN_HERE
   ADMIN_EMAIL_PASSWORD=YOUR_PASSWORD_HERE
   SECRET_KEY=YOUR_SECRET_KEY_HERE
   ```
3. Коммитьте только `.example` файл
4. На VPS вручную создайте `env.production` с реальными значениями

---

## 🔄 Синхронизация между локальным Mac и VPS

### Обновить VPS с локального Mac:

```bash
# 1. Закоммитить изменения локально
cd /Users/Maksim_Chamiec/BakeryMiniAppServer
git add .
git commit -m "🔧 My changes"
git push origin main

# 2. Обновить VPS
ssh -i ~/.ssh/id_rsa ubuntu@178.163.244.86 "\
  cd /home/ubuntu/BakeryMiniAppServer && \
  git pull origin main && \
  sudo systemctl restart bakery-bot"
```

---

### Получить изменения с VPS на локальный Mac:

```bash
# 1. На VPS: закоммитить изменения (если есть)
ssh -i ~/.ssh/id_rsa ubuntu@178.163.244.86 "\
  cd /home/ubuntu/BakeryMiniAppServer && \
  git add . && \
  git commit -m '🔧 Changes from VPS' && \
  git push origin main"

# 2. На Mac: получить изменения
cd /Users/Maksim_Chamiec/BakeryMiniAppServer
git pull origin main
```

---

## 📊 Проверка состояния

### На локальном Mac:

```bash
cd /Users/Maksim_Chamiec/BakeryMiniAppServer

# Какая ветка активна
git branch

# Последний коммит
git log -1 --oneline

# Есть ли незакоммиченные изменения
git status
```

---

### На VPS:

```bash
ssh -i ~/.ssh/id_rsa ubuntu@178.163.244.86 "\
  cd /home/ubuntu/BakeryMiniAppServer && \
  git branch && \
  echo '---' && \
  git log -1 --oneline && \
  echo '---' && \
  git status"
```

---

## 🧹 Очистка и обслуживание

### Очистка Git репозитория:

```bash
# Удалить ветки, которые уже влиты в main
git branch --merged | grep -v "\*" | xargs -n 1 git branch -d

# Очистить удалённые ветки
git fetch --prune

# Оптимизировать репозиторий (сжать историю)
git gc --aggressive --prune=now
```

---

### Очистка VPS:

```bash
ssh -i ~/.ssh/id_rsa ubuntu@178.163.244.86 "\
  cd /home/ubuntu/BakeryMiniAppServer && \
  find . -type d -name __pycache__ -exec rm -rf {} + 2>/dev/null; \
  find . -name '*.pyc' -delete 2>/dev/null; \
  find . -name '*.log' -mtime +7 -delete 2>/dev/null; \
  echo 'Cleanup completed'"
```

---

## 🎓 Полезные алиасы для Git

Добавьте в `~/.gitconfig` или `~/.zshrc`:

```bash
# В ~/.zshrc
alias gs='git status'
alias ga='git add'
alias gc='git commit -m'
alias gp='git push origin'
alias gl='git log --oneline -10'
alias gd='git diff'

# Использование:
gs           # git status
ga .         # git add .
gc "Fix bug" # git commit -m "Fix bug"
gp main      # git push origin main
```

---

## 📞 Контакты и ссылки

- **GitHub репозиторий:** https://github.com/maxchamiec/BakeryMiniAppServer
- **VPS IP:** 178.163.244.86
- **WebApp URL:** https://miniapp.drazhin.by/bot-app/
- **Telegram bot:** @drazhin_bot

---

## 🎯 Итоговый чеклист для деплоя

- [ ] Изменения протестированы локально
- [ ] Все файлы добавлены в Git (`git add`)
- [ ] Создан коммит с понятным сообщением (`git commit`)
- [ ] Изменения отправлены на GitHub (`git push`)
- [ ] VPS обновлён (`git pull` на сервере)
- [ ] Бот перезапущен (`systemctl restart`)
- [ ] Логи проверены (нет ошибок)
- [ ] Функционал протестирован (заказы, кнопки, API)

---

**Готово! 🚀 Теперь у вас есть полное руководство по работе с Git и деплою на VPS!**

