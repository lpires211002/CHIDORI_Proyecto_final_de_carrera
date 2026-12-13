"""
Chidori · Etapa III · ingesta de las 24 h previas → nutrientes por sesión.

    python alimentos.py            # → alimentos/tabla_nutricional.csv y alimentos_por_sesion.csv

1. Baja la tabla USDA FoodData Central (SR Legacy, dominio público) a
   `datos/usda/` la primera vez (~6 MB, no se commitea).
2. Arma `alimentos/tabla_nutricional.csv`: cada alimento del CATALOGO por 100 g
   y por porción. Los compuestos (tostado, fernet con coca…) son mezclas por
   peso de varios alimentos USDA. Lo que no está en USDA va con un sustituto
   (columna `fuente`): verificarlo con ARGENFOODS si se usa en la tesis.
3. Lee `alimentos/ingesta_por_sesion.csv` (una fila por alimento mencionado en
   una sesión, cargada a mano a partir del texto `food_24h`) y suma por sesión
   → `alimentos_por_sesion.csv`, que el notebook agrega solo a la tabla de features.

Las porciones son DECISIONES (como los umbrales de config.py): están acá para
que queden versionadas. Si el texto da una cantidad, va en `gramos` y manda.
"""
import io
import sys
import urllib.request
import zipfile

import pandas as pd

from config import AQUI, DATOS, ETIQUETAS_MANUALES

USDA_URL = "https://fdc.nal.usda.gov/fdc-datasets/FoodData_Central_sr_legacy_food_csv_2018-04.zip"
USDA_DIR = DATOS / "usda"
CARPETA = AQUI / "alimentos"
TABLA = CARPETA / "tabla_nutricional.csv"
INGESTA = CARPETA / "ingesta_por_sesion.csv"
SALIDA = AQUI / "alimentos_por_sesion.csv"

# columna  →  (nutrient_nbr de USDA, unidad)
NUTRIENTES = {
    "agua_g":      (255, "g"),
    "cho_g":       (205, "g"),     # carbohidratos por diferencia
    "azucares_g":  (269, "g"),
    "fibra_g":     (291, "g"),
    "prot_g":      (203, "g"),
    "grasas_g":    (204, "g"),
    "na_mg":       (307, "mg"),
    "k_mg":        (306, "mg"),
    "ca_mg":       (301, "mg"),
    "mg_mg":       (304, "mg"),
    "p_mg":        (305, "mg"),
    "cafeina_mg":  (262, "mg"),
    "alcohol_g":   (221, "g"),
    "kcal":        (208, "kcal"),
}

# alimento  →  (porción en g, [(fdc_id, fracción del peso), ...], fuente / supuesto)
# fdc_id None = agua pura. Bebidas: 1 ml ≈ 1 g.
CATALOGO = {
    # ── bebidas ──
    "agua":                  (500, [(None, 1)], "agua pura · porción: botella chica"),
    "cafe":                  (150, [(171890, 1)], "USDA café filtrado · porción: taza"),
    "mate":                  (500, [(173227, 1)], "SUSTITUTO: té negro (USDA no tiene mate) · porción: una mateada ~0,5 L"),
    "mate_cocido_con_leche": (250, [(173227, .7), (171265, .3)], "SUSTITUTO: té negro 70 % + leche entera 30 %"),
    "coca_cola":             (250, [(174852, 1)], "USDA cola regular · porción: vaso"),
    "leche":                 (200, [(171265, 1)], "USDA leche entera · porción: vaso"),
    "tinto_de_verano":       (300, [(173190, .5), (173205, .5)], "vino tinto 50 % + gaseosa lima-limón 50 %"),
    "fernet_con_coca":       (300, [(174815, .3), (174852, .7)], "SUSTITUTO: destilado 40 % vol (fernet ~39 %) 30 % + cola 70 %"),
    # ── comidas ──
    "pan":                   (50,  [(172675, 1)], "USDA pan francés · porción: un pancito"),
    "tostadas":              (40,  [(174925, 1)], "USDA pan blanco tostado · porción: 2 tostadas"),
    "tostado":               (150, [(174924, .6), (173864, .2), (170847, .2)], "pan de molde 60 % + jamón 20 % + mozzarella 20 %"),
    "pollo":                 (150, [(171477, 1)], "USDA pechuga asada"),
    "papas":                 (200, [(170112, 1)], "USDA papa al horno con sal"),
    "papas_fritas":          (150, [(170698, 1)], "USDA papas fritas"),
    "fideos":                (250, [(169751, 1)], "USDA pasta cocida con sal · porción: plato"),
    "lasagna":               (300, [(172114, 1)], "USDA lasaña con salsa de carne"),
    "factura":               (50,  [(174987, 1)], "USDA croissant de manteca (medialuna, factura)"),
    "torta_frita":           (60,  [(174990, 1)], "SUSTITUTO: dona tipo torta, simple"),
    "huevo":                 (50,  [(173424, 1)], "USDA huevo duro · porción: 1 unidad"),
    "milanesa":              (150, [(173346, 1)], "SUSTITUTO: tiras de pollo empanadas (USDA no tiene milanesa de carne)"),
    "bondiola":              (150, [(167844, 1)], "USDA paleta de cerdo asada"),
    "chorizo":               (100, [(173859, 1)], "USDA chorizo CRUDO (cocido pierde agua) · porción: 1 unidad"),
    "carne":                 (200, [(168633, 1)], "USDA bife de cuadril a la parrilla"),
    "pizza":                 (220, [(170317, 1)], "USDA pizza de muzzarella · porción: 2 porciones"),
    "empanada":              (90,  [(167660, 1)], "USDA empanada de carne · porción: 1 unidad"),
    "arroz":                 (200, [(168878, 1)], "USDA arroz blanco cocido"),
    "poke":                  (400, [(168878, .5), (175159, .35), (170457, .15)], "arroz 50 % + atún crudo 35 % + tomate 15 %"),
    "helado":                (100, [(167575, 1)], "USDA helado de vainilla"),
    "apple_crumble":         (120, [(169601, 1)], "USDA apple crisp"),
    "cookies_con_nutella":   (45,  [(172716, .65), (168000, .35)], "cookies de chips 65 % + crema de avellanas 35 %"),
    "mana":                  (30,  [(174971, 1)], "USDA galletitas dulces de vainilla · porción: 4 unidades"),
    "granola_con_miel":      (65,  [(171646, .75), (169640, .25)], "granola 75 % + miel 25 %"),
    "barrita_proteica":      (50,  [(173158, 1)], "USDA barra proteica (South Beach)"),
    "pomelo":                (120, [(173033, 1)], "USDA pomelo · porción: medio"),
    "tomate":                (100, [(170457, 1)], "USDA tomate"),
}


def usda():
    """Carpeta con los CSV de SR Legacy; la baja si no está."""
    if not any(USDA_DIR.glob("*/food_nutrient.csv")):
        print("Bajando USDA SR Legacy…")
        USDA_DIR.mkdir(parents=True, exist_ok=True)
        with urllib.request.urlopen(USDA_URL) as r:
            zipfile.ZipFile(io.BytesIO(r.read())).extractall(USDA_DIR)
    return next(USDA_DIR.glob("*/food_nutrient.csv")).parent


def armar_tabla():
    d = usda()
    nut = pd.read_csv(d / "nutrient.csv")
    id_a_col = {nut.loc[nut["nutrient_nbr"] == nbr, "id"].iloc[0]: col for col, (nbr, _) in NUTRIENTES.items()}
    ids = {f for _, partes, _ in CATALOGO.values() for f, _ in partes if f is not None}
    fn = pd.read_csv(d / "food_nutrient.csv", usecols=["fdc_id", "nutrient_id", "amount"])
    fn = fn[fn["fdc_id"].isin(ids) & fn["nutrient_id"].isin(id_a_col)]
    por100 = fn.assign(col=fn["nutrient_id"].map(id_a_col)).pivot_table(
        index="fdc_id", columns="col", values="amount", aggfunc="first")
    por100 = por100.reindex(columns=list(NUTRIENTES)).fillna(0)   # USDA omite lo que es 0 (cafeína, alcohol)
    faltan = ids - set(por100.index)
    if faltan:
        sys.exit(f"fdc_id que no están en USDA: {sorted(faltan)}")
    agua = pd.Series(0.0, index=list(NUTRIENTES)); agua["agua_g"] = 100

    filas = []
    for nombre, (porcion, partes, fuente) in CATALOGO.items():
        v = sum(fr * (agua if f is None else por100.loc[f]) for f, fr in partes)
        filas.append({"alimento": nombre, "porcion_g": porcion,
                      **{f"{c}_100g": round(v[c], 2) for c in NUTRIENTES},
                      "fdc_ids": " + ".join("agua" if f is None else f"{f}×{fr:g}" for f, fr in partes),
                      "fuente": fuente})
    t = pd.DataFrame(filas)
    CARPETA.mkdir(exist_ok=True)
    t.to_csv(TABLA, index=False, encoding="utf-8")
    print(f"{TABLA.relative_to(AQUI)}: {len(t)} alimentos")
    return t


def por_sesion(tabla):
    if not INGESTA.exists():
        print(f"Falta {INGESTA.relative_to(AQUI)}: no se arma {SALIDA.name}")
        return
    ing = pd.read_csv(INGESTA, dtype={"nro_sesion": "Int64"}, comment="#")
    ing["alimento"] = ing["alimento"].str.strip().str.lower()

    # session_id desde paciente + nro de sesión, si no vino escrito
    et = pd.read_csv(ETIQUETAS_MANUALES, usecols=["session_id", "paciente", "nro_sesion"],
                     dtype={"nro_sesion": "Int64"}).dropna(subset=["nro_sesion"])
    clave = et.set_index(["paciente", "nro_sesion"])["session_id"]
    sin_id = ing["session_id"].isna() if "session_id" in ing else pd.Series(True, index=ing.index)
    ing.loc[sin_id, "session_id"] = [clave.get((p, n)) for p, n in zip(ing.loc[sin_id, "paciente"], ing.loc[sin_id, "nro_sesion"])]
    if ing["session_id"].isna().any():
        sys.exit("No encuentro la sesión de:\n" + ing[ing["session_id"].isna()].to_string())

    # gramos: lo declarado manda; si no, porciones × porción estándar
    t = tabla.set_index("alimento")
    con_cantidad = ing["gramos"].notna() | ing["porciones"].notna()
    desconocidos = set(ing.loc[con_cantidad, "alimento"]) - set(t.index)
    if desconocidos:
        sys.exit(f"Alimentos que no están en CATALOGO: {sorted(desconocidos)}")
    ing["g"] = ing["gramos"].fillna(ing["porciones"] * ing["alimento"].map(t["porcion_g"]))
    for c in NUTRIENTES:
        ing[c] = ing["g"] * ing["alimento"].map(t[f"{c}_100g"]) / 100

    s = ing.groupby("session_id").agg(
        **{f"ing_{c}": (c, lambda x: x.sum(min_count=1)) for c in NUTRIENTES},
        ing_n_items=("alimento", "size"),
        ing_sin_cantidad=("g", lambda x: int(x.isna().sum())),   # mencionado, pero sin cuánto
    ).reset_index()
    s.to_csv(SALIDA, index=False, encoding="utf-8")
    print(f"{SALIDA.name}: {len(s)} sesiones · {int(s['ing_sin_cantidad'].sum())} menciones sin cantidad (no suman)")


if __name__ == "__main__":
    por_sesion(armar_tabla())
