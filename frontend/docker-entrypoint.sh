#!/bin/sh
set -e

# Detect injected logo file
APP_LOGO_URL=""
if [ -n "${APP_LOGO_FILE}" ] && [ -f "${APP_LOGO_FILE}" ]; then
  EXT="${APP_LOGO_FILE##*.}"
  cp "${APP_LOGO_FILE}" "/usr/share/nginx/html/logo.${EXT}"
  APP_LOGO_URL="/logo.${EXT}"
elif [ -f "/etc/thweb/logo.svg" ]; then
  cp /etc/thweb/logo.svg /usr/share/nginx/html/logo.svg
  APP_LOGO_URL="/logo.svg"
elif [ -f "/etc/thweb/logo.png" ]; then
  cp /etc/thweb/logo.png /usr/share/nginx/html/logo.png
  APP_LOGO_URL="/logo.png"
elif [ -f "/usr/share/nginx/html/logo.svg" ]; then
  APP_LOGO_URL="/logo.svg"
elif [ -f "/usr/share/nginx/html/logo.png" ]; then
  APP_LOGO_URL="/logo.png"
elif [ -f "/usr/share/nginx/html/logo.webp" ]; then
  APP_LOGO_URL="/logo.webp"
fi

# Detect injected favicon file
APP_FAVICON_URL=""
if [ -n "${APP_FAVICON_FILE}" ] && [ -f "${APP_FAVICON_FILE}" ]; then
  EXT="${APP_FAVICON_FILE##*.}"
  cp "${APP_FAVICON_FILE}" "/usr/share/nginx/html/favicon.${EXT}"
  APP_FAVICON_URL="/favicon.${EXT}"
elif [ -f "/etc/thweb/favicon.svg" ]; then
  cp /etc/thweb/favicon.svg /usr/share/nginx/html/favicon.svg
  APP_FAVICON_URL="/favicon.svg"
elif [ -f "/etc/thweb/favicon.ico" ]; then
  cp /etc/thweb/favicon.ico /usr/share/nginx/html/favicon.ico
  APP_FAVICON_URL="/favicon.ico"
elif [ -f "/etc/thweb/favicon.png" ]; then
  cp /etc/thweb/favicon.png /usr/share/nginx/html/favicon.png
  APP_FAVICON_URL="/favicon.png"
fi

# Detect injected dashboard header file
APP_DASHBOARD_HEADER_URL=""
if [ -n "${APP_DASHBOARD_HEADER_FILE}" ] && [ -f "${APP_DASHBOARD_HEADER_FILE}" ]; then
  EXT="${APP_DASHBOARD_HEADER_FILE##*.}"
  cp "${APP_DASHBOARD_HEADER_FILE}" "/usr/share/nginx/html/dashboard-header.${EXT}"
  APP_DASHBOARD_HEADER_URL="/dashboard-header.${EXT}"
elif [ -f "/etc/thweb/dashboard-header.svg" ]; then
  cp /etc/thweb/dashboard-header.svg /usr/share/nginx/html/dashboard-header.svg
  APP_DASHBOARD_HEADER_URL="/dashboard-header.svg"
elif [ -f "/etc/thweb/dashboard_header.svg" ]; then
  cp /etc/thweb/dashboard_header.svg /usr/share/nginx/html/dashboard-header.svg
  APP_DASHBOARD_HEADER_URL="/dashboard-header.svg"
elif [ -f "/usr/share/nginx/html/dashboard-header.svg" ]; then
  APP_DASHBOARD_HEADER_URL="/dashboard-header.svg"
fi

# Detect and copy environment-specific PWA icons if present
if [ -n "${APP_FAVICON_FILE}" ]; then
  FAV_DIR=$(dirname "${APP_FAVICON_FILE}")
  FAV_BASE=$(basename "${APP_FAVICON_FILE}")
  FAV_PREFIX="${FAV_BASE%.*}"
  ENV_NAME=$(printf '%s' "${FAV_BASE}" | sed -e 's/^thweb_favicon_//' -e 's/\.png$//')

  if [ -f "${FAV_DIR}/thweb_appicon_${ENV_NAME}_192.png" ]; then
    cp "${FAV_DIR}/thweb_appicon_${ENV_NAME}_192.png" /usr/share/nginx/html/pwa-192x192.png
  elif [ -f "${FAV_DIR}/${FAV_PREFIX}_192.png" ]; then
    cp "${FAV_DIR}/${FAV_PREFIX}_192.png" /usr/share/nginx/html/pwa-192x192.png
  fi

  if [ -f "${FAV_DIR}/thweb_appicon_${ENV_NAME}_512.png" ]; then
    cp "${FAV_DIR}/thweb_appicon_${ENV_NAME}_512.png" /usr/share/nginx/html/pwa-512x512.png
  elif [ -f "${FAV_DIR}/${FAV_PREFIX}_512.png" ]; then
    cp "${FAV_DIR}/${FAV_PREFIX}_512.png" /usr/share/nginx/html/pwa-512x512.png
  fi

  if [ -f "${FAV_DIR}/thweb_appicon_${ENV_NAME}_maskable_512.png" ]; then
    cp "${FAV_DIR}/thweb_appicon_${ENV_NAME}_maskable_512.png" /usr/share/nginx/html/pwa-maskable-512x512.png
  elif [ -f "${FAV_DIR}/${FAV_PREFIX}_maskable_512.png" ]; then
    cp "${FAV_DIR}/${FAV_PREFIX}_maskable_512.png" /usr/share/nginx/html/pwa-maskable-512x512.png
  fi

  if [ -f "${FAV_DIR}/thweb_appicon_${ENV_NAME}_180.png" ]; then
    cp "${FAV_DIR}/thweb_appicon_${ENV_NAME}_180.png" /usr/share/nginx/html/apple-touch-icon.png
  elif [ -f "${FAV_DIR}/${FAV_PREFIX}_180.png" ]; then
    cp "${FAV_DIR}/${FAV_PREFIX}_180.png" /usr/share/nginx/html/apple-touch-icon.png
  fi
fi

# Detect and copy injected privacy policy files
if [ -d "/etc/thweb/privacy" ]; then
  cp -f /etc/thweb/privacy/* /usr/share/nginx/html/ 2>/dev/null || true
elif [ -d "/etc/thweb/datenschutz" ]; then
  cp -f /etc/thweb/datenschutz/* /usr/share/nginx/html/ 2>/dev/null || true
fi

# Detect and copy injected info pages
if [ -d "/etc/thweb/info-pages" ]; then
  mkdir -p /usr/share/nginx/html/info-pages
  cp -rf /etc/thweb/info-pages/* /usr/share/nginx/html/info-pages/ 2>/dev/null || true
fi

# Update index.html title tag if APP_TITLE is set
if [ -n "${APP_TITLE}" ]; then
  ESCAPED_TITLE=$(printf '%s\n' "${APP_TITLE}" | sed -e 's/[\\/&]/\\&/g')
  sed -i "s/<title>.*<\/title>/<title>${ESCAPED_TITLE}<\/title>/g" /usr/share/nginx/html/index.html
fi

# Determine PWA app name based on explicit variable or environment detection
PWA_APP_NAME="${APP_PWA_NAME}"
if [ -z "${PWA_APP_NAME}" ]; then
  if echo "${DOMAIN_NAME}" | grep -q "dev" || echo "${APP_FAVICON_FILE}" | grep -q "dev"; then
    PWA_APP_NAME="Tollhaus App dev"
  elif echo "${DOMAIN_NAME}" | grep -q "next" || echo "${APP_FAVICON_FILE}" | grep -q "prodnext" || echo "${APP_FAVICON_FILE}" | grep -q "next"; then
    PWA_APP_NAME="Tollhaus App prod-next"
  else
    PWA_APP_NAME="Tollhaus App"
  fi
fi

if [ -f "/usr/share/nginx/html/manifest.webmanifest" ]; then
  ESCAPED_PWA_NAME=$(printf '%s\n' "${PWA_APP_NAME}" | sed -e 's/[\\/&]/\\&/g')
  sed -i "s/\"name\":\"[^\"]*\"/\"name\":\"${ESCAPED_PWA_NAME}\"/g" /usr/share/nginx/html/manifest.webmanifest
  sed -i "s/\"short_name\":\"[^\"]*\"/\"short_name\":\"${ESCAPED_PWA_NAME}\"/g" /usr/share/nginx/html/manifest.webmanifest
fi

if [ -f "/usr/share/nginx/html/index.html" ]; then
  ESCAPED_PWA_NAME=$(printf '%s\n' "${PWA_APP_NAME}" | sed -e 's/[\\/&]/\\&/g')
  sed -i "s|<meta name=\"apple-mobile-web-app-title\" content=\"[^\"]*\"|<meta name=\"apple-mobile-web-app-title\" content=\"${ESCAPED_PWA_NAME}\"|g" /usr/share/nginx/html/index.html
fi

# Update index.html favicon link if APP_FAVICON_URL is set
if [ -n "${APP_FAVICON_URL}" ]; then
  ESCAPED_FAVICON=$(printf '%s\n' "${APP_FAVICON_URL}" | sed -e 's/[\\/&]/\\&/g')
  sed -i "s|<link rel=\"icon\"[^>]*>|<link rel=\"icon\" href=\"${ESCAPED_FAVICON}\" />|g" /usr/share/nginx/html/index.html
fi

SAFE_APP_TITLE=$(printf '%s' "${APP_TITLE:-}" | sed 's/\\/\\\\/g; s/"/\\"/g')
SAFE_APP_LOGO_URL=$(printf '%s' "${APP_LOGO_URL}" | sed 's/\\/\\\\/g; s/"/\\"/g')
SAFE_APP_FAVICON_URL=$(printf '%s' "${APP_FAVICON_URL}" | sed 's/\\/\\\\/g; s/"/\\"/g')
SAFE_APP_DASHBOARD_HEADER_URL=$(printf '%s' "${APP_DASHBOARD_HEADER_URL}" | sed 's/\\/\\\\/g; s/"/\\"/g')

# Generate runtime env-config.js from container environment variables
cat <<EOF > /usr/share/nginx/html/env-config.js
window.ENV = Object.assign({
  GOOGLE_CLIENT_ID: "${GOOGLE_CLIENT_ID:-mock}",
  GOOGLE_PROTECTED_DATA_CLIENT_ID: "${GOOGLE_PROTECTED_DATA_CLIENT_ID:-mock-protected-data}"
}, window.ENV || {});
EOF

if [ -n "${SAFE_APP_TITLE}" ]; then
  cat <<EOF >> /usr/share/nginx/html/env-config.js
window.ENV.APP_TITLE = "${SAFE_APP_TITLE}";
EOF
fi

if [ -n "${SAFE_APP_LOGO_URL}" ]; then
  cat <<EOF >> /usr/share/nginx/html/env-config.js
window.ENV.APP_LOGO_URL = "${SAFE_APP_LOGO_URL}";
EOF
fi

if [ -n "${SAFE_APP_FAVICON_URL}" ]; then
  cat <<EOF >> /usr/share/nginx/html/env-config.js
window.ENV.APP_FAVICON_URL = "${SAFE_APP_FAVICON_URL}";
EOF
fi

if [ -n "${SAFE_APP_DASHBOARD_HEADER_URL}" ]; then
  cat <<EOF >> /usr/share/nginx/html/env-config.js
window.ENV.APP_DASHBOARD_HEADER_URL = "${SAFE_APP_DASHBOARD_HEADER_URL}";
EOF
fi

# Select Nginx template based on USE_TLS
export DOMAIN_NAME="${DOMAIN_NAME:-localhost}"
export BACKEND_HOST="${BACKEND_HOST:-backend}"
export SYNC_HOST="${SYNC_HOST:-sync}"
export SYNC_PORT="${SYNC_PORT:-8090}"

if [ "${USE_TLS}" = "true" ] || [ "${USE_TLS}" = "1" ]; then
  echo "Configuring Nginx for TLS (HTTPS) on port 443 with DOMAIN_NAME=${DOMAIN_NAME}..."
  envsubst '${DOMAIN_NAME} ${PROXY_SHARED_SECRET} ${BACKEND_HOST} ${SYNC_HOST} ${SYNC_PORT}' < /etc/nginx/templates/nginx.tls.conf.template > /etc/nginx/conf.d/default.conf
else
  echo "Configuring Nginx for HTTP on port 80 with DOMAIN_NAME=${DOMAIN_NAME}..."
  envsubst '${DOMAIN_NAME} ${PROXY_SHARED_SECRET} ${BACKEND_HOST} ${SYNC_HOST} ${SYNC_PORT}' < /etc/nginx/templates/nginx.http.conf.template > /etc/nginx/conf.d/default.conf
fi

# Execute original Nginx CMD
exec "$@"
