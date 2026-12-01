#!/bin/bash
# Chidori · Analisis_EDA — doble clic en Finder.
# Crea un entorno propio (.venv) en esta carpeta, instala requirements.txt,
# registra el kernel "Python (Chidori)" y corre pipeline_etapa3.ipynb una vez
# para verificar. No toca el Python del sistema ni la base de datos.
cd "$(dirname "$0")" || exit 1
trap 'echo; echo "✗ Falló el paso anterior. Copiá lo de arriba y pasáselo a Claude."; read -r -p "Enter para cerrar"; exit 1' ERR
set -e
echo "== Chidori · instalación del entorno de análisis =="

PY=""
for c in "$HOME/anaconda3/bin/python" "$HOME/opt/anaconda3/bin/python" "/opt/anaconda3/bin/python" \
         "$HOME/miniconda3/bin/python" "$HOME/opt/miniconda3/bin/python" "/opt/miniconda3/bin/python" \
         "/opt/homebrew/bin/python3" "/usr/local/bin/python3" "$(command -v python3 || true)" "$(command -v python || true)"; do
  if [ -n "$c" ] && [ -x "$c" ] && "$c" -c 'import sys, venv; sys.exit(0 if sys.version_info >= (3, 9) else 1)' 2>/dev/null; then
    PY="$c"; break
  fi
done
if [ -z "$PY" ]; then
  echo "No encontré Python 3.9 o más nuevo. Instalalo (python.org o Anaconda) y volvé a hacer doble clic acá."
  read -r -p "Enter para cerrar"; exit 1
fi
echo "Python base: $PY ($("$PY" --version 2>&1))"

if [ ! -x .venv/bin/python ]; then
  echo "Creando el entorno .venv ..."
  "$PY" -m venv .venv
fi
echo "Instalando dependencias (la primera vez tarda unos minutos) ..."
.venv/bin/python -m pip install --upgrade pip --quiet
.venv/bin/python -m pip install -r requirements.txt --quiet
.venv/bin/python -m ipykernel install --user --name chidori --display-name "Python (Chidori)" >/dev/null
echo "✓ Dependencias instaladas. Kernel \"Python (Chidori)\" registrado."

if [ -f datos/extraccion.json ]; then
  echo "Corriendo pipeline_etapa3.ipynb para verificar (~30 s) ..."
  .venv/bin/python -m nbconvert --to notebook --execute --inplace \
      --ExecutePreprocessor.timeout=600 --ExecutePreprocessor.kernel_name=chidori pipeline_etapa3.ipynb
  echo "✓ El notebook corrió completo."
else
  echo "(No hay datos/ todavía: corré primero .venv/bin/python extraer.py)"
fi
echo
echo "Listo. Para abrir el notebook: doble clic en abrir_notebook.command"
read -r -p "Enter para cerrar"
