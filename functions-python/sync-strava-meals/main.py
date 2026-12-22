import re
from functools import partial

import functions_framework
from flask import jsonify
import requests
from google.auth.exceptions import GoogleAuthError, TransportError
from google.auth.transport.requests import Request as GoogleRequest
from google.cloud import firestore
from google.oauth2 import id_token

db = firestore.Client()

STRAVA_BASE_URL = "https://app.strava.cz"
STRAVA_API_URL = f"{STRAVA_BASE_URL}/api"
STRAVA_TIMEOUT_S = 15  # bez limitu by zaseknutá strava.cz držela funkci celých 60 s

# Ověření volajícího — stejný postup jako netlify/lib/familyAuth.cjs
PROJECT_ID = "iotuyapp"
# Dokument čitelný jen pro rodinu; maska na neexistující pole = nic se nestahuje
FAMILY_PROBE_URL = (
    f"https://firestore.googleapis.com/v1/projects/{PROJECT_ID}/databases/(default)"
    "/documents/appSettings/main?mask.fieldPaths=overeniRodiny"
)
AUTH_TIMEOUT_S = 5
CLOCK_TOLERANCE_S = 120
# Ostrý web a náhledy nasazení na Netlify
ALLOWED_ORIGIN = re.compile(r"https://([a-z0-9-]+--)?iottuyapp\.netlify\.app")


class AuthError(Exception):
    def __init__(self, status, message):
        super().__init__(message)
        self.status = status


def check_caller(request):
    """Pustí jen přihlášeného člena rodiny, jinak AuthError (401/403)."""
    match = re.fullmatch(r"Bearer\s+(\S+)", request.headers.get("Authorization", ""), re.IGNORECASE)
    if not match:
        raise AuthError(401, "Chybí přihlášení")
    token = match.group(1)

    # 1) podpis, platnost a projekt tokenu
    try:
        payload = id_token.verify_firebase_token(
            token,
            partial(GoogleRequest(), timeout=AUTH_TIMEOUT_S),
            audience=PROJECT_ID,
            clock_skew_in_seconds=CLOCK_TOLERANCE_S,
        )
    except TransportError:
        raise  # Google teď neodpovídá — to není vina volajícího
    except (GoogleAuthError, ValueError):
        raise AuthError(401, "Neplatné nebo prošlé přihlášení")
    if payload.get("iss") != f"https://securetoken.google.com/{PROJECT_ID}" or not payload.get("sub"):
        raise AuthError(401, "Neplatné nebo prošlé přihlášení")

    # 2) člen rodiny? Rozhodnou pravidla Firestore (isFamily). Musí se číst přes
    # REST s tokenem volajícího — klient `db` je správce a prošel by vždycky.
    resp = requests.get(
        FAMILY_PROBE_URL,
        headers={"Authorization": f"Bearer {token}"},
        timeout=AUTH_TIMEOUT_S,
    )
    if resp.status_code in (401, 403):
        raise AuthError(403, "Tenhle účet nepatří do rodiny")
    if resp.status_code not in (200, 404):
        raise Exception(f"Firestore: HTTP {resp.status_code}")


def get_cors_headers(request):
    origin = request.headers.get("Origin", "")
    if not ALLOWED_ORIGIN.fullmatch(origin):
        return {}
    return {
        "Access-Control-Allow-Origin": origin,
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type, Authorization",
        "Vary": "Origin",
    }


def get_credentials():
    doc = db.collection("appConfig").document("apiKeys").get()
    if not doc.exists:
        raise Exception("appConfig/apiKeys dokument neexistuje")
    data = doc.to_dict()
    return {
        "username": data.get("strava_username", ""),
        "password": data.get("strava_password", ""),
        "canteen": data.get("strava_canteen", ""),
    }


def strava_login(session, credentials):
    session.get(f"{STRAVA_BASE_URL}/en/prihlasit-se?jidelna", timeout=STRAVA_TIMEOUT_S)
    headers = {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
        "Content-Type": "text/plain;charset=UTF-8",
        "Origin": STRAVA_BASE_URL,
        "Referer": f"{STRAVA_BASE_URL}/en/prihlasit-se?jidelna",
    }
    payload = {
        "cislo": credentials["canteen"],
        "jmeno": credentials["username"],
        "heslo": credentials["password"],
        "zustatPrihlasen": True,
        "environment": "W",
        "lang": "CZ",
    }
    resp = session.post(f"{STRAVA_API_URL}/login", json=payload, headers=headers, timeout=STRAVA_TIMEOUT_S)
    if resp.status_code != 200:
        raise Exception(f"Login failed: {resp.status_code}")
    data = resp.json()
    user = data.get("uzivatel", {})
    return {
        "sid": data.get("sid", ""),
        "s5url": data.get("s5url", ""),
        "balance": user.get("konto", 0.0),
        "canteen_name": user.get("nazevJidelny", ""),
        "full_name": user.get("jmeno", ""),
    }, headers


def fetch_menu(session, credentials, login_data, headers):
    payload = {
        "cislo": credentials["canteen"],
        "sid": login_data["sid"],
        "s5url": login_data["s5url"],
        "lang": "CZ",
        "konto": login_data["balance"],
        "podminka": "",
        "ignoreCert": False,
    }
    resp = session.post(f"{STRAVA_API_URL}/objednavky", json=payload, headers=headers, timeout=STRAVA_TIMEOUT_S)
    if resp.status_code != 200:
        raise Exception(f"Menu fetch failed: {resp.status_code}")
    raw = resp.json()
    meals = []
    for key, table in raw.items():
        if not key.startswith("table"):
            continue
        if not isinstance(table, list):
            continue
        for meal in table:
            if not meal.get("delsiPopis") and not meal.get("alergeny"):
                continue
            if meal.get("nazev") == meal.get("druh_popis"):
                continue
            restriction = meal.get("omezeniObj", {}).get("den", "")
            if "VP" in restriction:
                continue
            raw_date = meal.get("datum", "")
            if len(raw_date) >= 10:
                date = f"{raw_date[6:10]}-{raw_date[3:5]}-{raw_date[0:2]}"
            else:
                continue
            meal_type = meal.get("druh_popis", "")
            meals.append({
                "date": date,
                "type": meal_type,
                "name": meal.get("nazev", ""),
                "ordered": meal.get("pocet", 0) == 1,
                "price": float(meal.get("cena", 0)),
            })
    return meals


def strava_logout(session, credentials, login_data, headers):
    payload = {
        "sid": login_data["sid"],
        "cislo": credentials["canteen"],
        "url": login_data["s5url"],
        "lang": "CZ",
        "ignoreCert": "false",
    }
    try:
        session.post(f"{STRAVA_API_URL}/logOut", json=payload, headers=headers, timeout=5)
    except Exception:
        pass


@functions_framework.http
def sync_strava_meals(request):
    cors_headers = get_cors_headers(request)
    if request.method == "OPTIONS":
        return ("", 204, cors_headers)

    # Dřív než cokoli jiného: bez člena rodiny se nečtou hesla ani nevolá strava.cz
    try:
        check_caller(request)
    except AuthError as e:
        print(f"Odmítnuto ({e.status}): {e}")
        return jsonify({"success": False, "error": str(e)}), e.status, cors_headers
    except Exception as e:
        print(f"Přihlášení nejde ověřit: {e}")
        return jsonify({
            "success": False,
            "error": "Přihlášení teď nejde ověřit, zkus to za chvíli",
        }), 503, cors_headers

    try:
        credentials = get_credentials()
        if not credentials["username"] or not credentials["password"]:
            return jsonify({"success": False, "error": "Chybí přihlašovací údaje ke strava.cz"}), 400, cors_headers
        session = requests.Session()
        login_data, headers = strava_login(session, credentials)
        meals = fetch_menu(session, credentials, login_data, headers)
        strava_logout(session, credentials, login_data, headers)
        if not meals:
            # Prázdná odpověď (prázdniny, výpadek) nesmí přepsat uložený jídelníček
            return jsonify({
                "success": False,
                "error": "Strava.cz teď žádný jídelníček neposlala, zůstává ten uložený",
            }), 200, cors_headers
        ordered_by_date = {}
        for meal in meals:
            date = meal["date"]
            if meal["ordered"]:
                if date not in ordered_by_date:
                    ordered_by_date[date] = []
                ordered_by_date[date].append({
                    "type": meal["type"],
                    "name": meal["name"],
                    "price": meal["price"],
                })
        doc_ref = db.collection("mealOrders").document("johanka")
        doc_ref.set({
            "orders": ordered_by_date,
            "lastSync": firestore.SERVER_TIMESTAMP,
            "canteenName": login_data["canteen_name"],
            "userName": login_data["full_name"],
            "balance": login_data["balance"],
        })
        return jsonify({
            "success": True,
            "orderedDays": len(ordered_by_date),
            "totalMeals": len(meals),
            "orders": ordered_by_date,
        }), 200, cors_headers
    except Exception as e:
        # Podrobnosti jen do logu funkce, volajícímu ne
        print(f"Synchronizace selhala: {type(e).__name__}: {e}")
        return jsonify({
            "success": False,
            "error": "Jídelníček se nepodařilo stáhnout ze strava.cz, zkus to za chvíli",
        }), 500, cors_headers
