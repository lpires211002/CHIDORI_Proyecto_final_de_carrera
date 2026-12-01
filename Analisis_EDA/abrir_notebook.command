#!/bin/bash
# Chidori · abre pipeline_etapa3.ipynb en JupyterLab con el entorno de esta carpeta.
cd "$(dirname "$0")" || exit 1
if [ ! -x .venv/bin/jupyter ]; then
  echo "Primero hacé doble clic en instalar_entorno.command."; read -r -p "Enter para cerrar"; exit 1
fi
exec .venv/bin/jupyter lab pipeline_etapa3.ipynb
