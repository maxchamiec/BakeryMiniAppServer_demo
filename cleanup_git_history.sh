#!/bin/bash
# Git History Cleanup Script for Demo Repository
# This script creates a clean Git repository without sensitive history

echo "🧹 Starting Git history cleanup..."

# Create a backup of current state
echo "📦 Creating backup..."
cp -r . ../BakeryMiniAppServer_backup_$(date +%Y%m%d_%H%M%S)

# Remove existing .git directory
echo "🗑️  Removing existing Git history..."
rm -rf .git

# Initialize new Git repository
echo "🆕 Initializing new Git repository..."
git init

# Add all files
echo "📝 Adding files to new repository..."
git add .

# Create initial commit
echo "💾 Creating initial commit..."
git commit -m "Initial commit: Demo version of Bakery Mini App Server

- Removed all sensitive information
- Added demo configuration files
- Updated documentation for public use
- Cleaned Git history

⚠️  DEMO VERSION: Replace all placeholder values with your actual configuration before deployment."

# Set up remote (replace with your actual repository URL)
echo "🔗 Setting up remote repository..."
echo "⚠️  Remember to update the remote URL:"
echo "git remote add origin https://github.com/yourusername/BakeryMiniAppServer.git"
echo "git branch -M main"
echo "git push -u origin main"

echo "✅ Git history cleanup completed!"
echo ""
echo "📋 Next steps:"
echo "1. Update remote URL: git remote add origin YOUR_REPO_URL"
echo "2. Push to GitHub: git push -u origin main"
echo "3. Configure your environment variables in .env file"
echo "4. Update placeholder values in configuration files"
echo ""
echo "⚠️  IMPORTANT: This is now a clean demo repository ready for public sharing!"
