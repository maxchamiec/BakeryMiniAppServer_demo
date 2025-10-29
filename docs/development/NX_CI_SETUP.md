# Nx CI Setup Guide

## Overview
This project now includes Nx CI configuration for automated testing, linting, and building in GitHub Actions.

## What was configured:

### 1. CI Workflow (`.github/workflows/ci.yml`)
- **Triggers**: Runs on push to main branches and pull requests
- **Features**:
  - Python 3.11 setup
  - Node.js setup for Nx
  - Dependency caching
  - Nx affected builds (only runs tasks for changed code)
  - Nx Cloud integration (optional)
  - Python testing with pytest
  - Python linting with flake8
  - Code formatting checks with black

### 2. Nx Configuration Files
- **`nx.json`**: Main Nx workspace configuration
- **`project.json`**: Project-specific targets for bakery-server
- **`package.json`**: Node.js dependencies for Nx

### 3. Enhanced Dependencies (`requirements.txt`)
Added development and testing dependencies:
- `pytest>=7.4.0` - Testing framework
- `pytest-asyncio>=0.21.0` - Async testing support
- `flake8>=6.0.0` - Code linting
- `black>=23.0.0` - Code formatting

## Available Nx Commands:

```bash
# Run all affected tasks (lint, test, build)
./nx affected -t lint test build

# Run specific targets
./nx run bakery-server:test
./nx run bakery-server:lint
./nx run bakery-server:build
./nx run bakery-server:format

# Show project graph
./nx graph

# Show projects
./nx show projects
```

## CI Features:

### Affected Builds
Nx automatically detects which parts of your codebase have changed and only runs tests/linting for those parts, significantly speeding up CI runs.

### Nx Cloud Integration
Your workspace is connected to Nx Cloud (ID: `68f9b98387059b71b3bb0724`), which provides:
- Distributed task execution
- Remote caching
- Build insights and analytics

### Parallel Execution
The CI workflow can run tasks in parallel when using Nx Cloud distributed execution.

## Usage:

1. **Local Development**:
   ```bash
   # Install dependencies
   pip install -r requirements.txt
   npm install
   
   # Run affected tasks
   ./nx affected -t lint test build
   ```

2. **CI/CD**:
   - The workflow runs automatically on push/PR
   - Check the Actions tab in GitHub for results
   - Failed builds will be reported in PR comments

## Customization:

To modify the CI workflow:
1. Edit `.github/workflows/ci.yml`
2. Add or remove targets in `project.json`
3. Configure additional Nx features in `nx.json`

## Troubleshooting:

- If Nx commands fail, check that all dependencies are installed
- For Python-specific issues, ensure PYTHONPATH is set correctly
- Check Nx Cloud connection if distributed execution is enabled

## Next Steps:

1. Commit these changes to your repository
2. Push to trigger the CI workflow
3. Monitor the Actions tab for successful runs
4. Consider enabling Nx Cloud distributed execution for faster builds
