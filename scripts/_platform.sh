#!/usr/bin/env bash
# Shared platform setup for the Rainuo local stack scripts.
#
# On Windows (Git Bash / MSYS2) the portable toolchains live under
# %USERPROFILE%\rainuo-tools (override with RAINUO_TOOLS_DIR):
#   go/       Go toolchain
#   postgres/ PostgreSQL 16 binaries (EDB zip layout)
#   redis/    Windows Redis build (single dir containing redis-server.exe)
# On macOS / Linux the original Homebrew paths are used.

rainuo_setup_platform() {
  case "$(uname -s)" in
    MINGW*|MSYS*|CYGWIN*)
      RAINUO_IS_WINDOWS=1
      local tools_dir="${RAINUO_TOOLS_DIR:-${HOME}/rainuo-tools}"
      local redis_bin="${tools_dir}/redis"
      local d
      for d in "${tools_dir}"/redis/*/; do
        if [[ -f "${d}/redis-server.exe" ]]; then
          redis_bin="${d%/}"
          break
        fi
      done
      export PATH="${tools_dir}/go/bin:${tools_dir}/postgres/bin:${redis_bin}:${PATH}"
      ;;
    *)
      RAINUO_IS_WINDOWS=0
      export PATH="/opt/homebrew/opt/postgresql@16/bin:/opt/homebrew/bin:/usr/local/bin:${PATH}"
      ;;
  esac
}

# Echoes the compiled binary path, preferring the Windows .exe sibling.
rainuo_pick_bin() {
  local base="$1"
  if [[ -f "${base}.exe" ]]; then
    echo "${base}.exe"
  else
    echo "$1"
  fi
}

# Writes the real Windows PID for a just-backgrounded native process. Git Bash
# job PIDs ($!) are MSYS2-internal and useless to Windows APIs (taskkill,
# Python os.kill); ps -W maps them to WINPIDs.
rainuo_record_pid() {
  local cyg_pid="$1"
  local pid_file="$2"
  if [[ "${RAINUO_IS_WINDOWS}" == "1" ]]; then
    local win_pid
    win_pid="$(ps -W | awk -v p="${cyg_pid}" '$1 == p {print $4}')"
    if [[ -n "${win_pid}" ]]; then
      echo "${win_pid}" > "${pid_file}"
      return
    fi
  fi
  echo "${cyg_pid}" > "${pid_file}"
}
