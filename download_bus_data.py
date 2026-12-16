import requests
import json
import os
import getpass
import time

BASE_URL = "https://datamall2.mytransport.sg/ltaodataservice"

# Ask for your API key without displaying it
API_KEY = os.environ.get("LTA_API_KEY") or getpass.getpass(
    "Enter your LTA API key: "
)

HEADERS = {
    "AccountKey": API_KEY,
    "accept": "application/json"
}

def download_dataset(name):
    all_records = []
    skip = 0

    print(f"\nDownloading {name}...")

    while True:
        url = f"{BASE_URL}/{name}"

        response = requests.get(
            url,
            headers=HEADERS,
            params={"$skip": skip},
            timeout=30
        )

        response.raise_for_status()
        batch = response.json().get("value", [])

        all_records.extend(batch)
        print(f"{name}: {len(all_records)} records")

        if len(batch) < 500:
            break

        skip += 500
        time.sleep(0.2)

    return all_records


def main():
    datasets = {}

    for name in ["BusStops", "BusRoutes", "BusServices"]:
        datasets[name] = download_dataset(name)

    with open("bus-data.json", "w", encoding="utf-8") as file:
        json.dump(datasets, file, separators=(",", ":"))

    print("\nSuccess! Created bus-data.json")


if __name__ == "__main__":
    main()
