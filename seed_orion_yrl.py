"""Create Orion's local YRL mapping from verified Avito, Cian and Yandex XML snapshots."""
import json
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

def read(path):
    root = ET.parse(path).getroot()
    for element in root.iter():
        element.tag = element.tag.split('}')[-1]
    return root

def unique(rows, key):
    result = {}
    for row in rows:
        k = key(row)
        if not k or k in result:
            raise ValueError(f'Missing or duplicate key: {k}')
        result[k] = row
    return result

def seed(avito, cian, yandex):
    ads = unique(read(avito).findall('Ad'), lambda ad: ad.findtext('ApartmentNumber'))
    lots = unique(read(cian).findall('object'), lambda lot: lot.findtext('ExternalId'))
    offers = unique(read(yandex).findall('offer'), lambda offer: offer.get('internal-id'))
    data = {'sections': {}, 'lots': {}}
    for key, offer in offers.items():
        lot = lots[key]
        ad = ads[lot.findtext('.//FlatNumber')]
        plan = lot.findtext('LayoutPhoto/FullUrl')
        section = offer.findtext('building-section')
        if not (section and plan and plan in [n.get('url') for n in ad.findall('Images/Image')]
                and plan in [n.text for n in offer.findall('image')]
                and ad.findtext('Floor') == offer.findtext('floor') == lot.findtext('FloorNumber')
                and float(ad.findtext('Square')) == float(offer.findtext('area/value')) == float(lot.findtext('TotalArea'))
                and offer.findtext('yandex-building-id') == '4002877'):
            raise ValueError(f'Cannot verify Orion lot {key}')
        house = offer.findtext('yandex-house-id', '')
        if data['sections'].setdefault(section, house) != house:
            raise ValueError(section)
        data['lots'][ad.findtext('Id')] = dict(id=key, number=ad.findtext('ApartmentNumber'),
            created=offer.findtext('creation-date'), section=section, plan=plan,
            kitchen=offer.findtext('kitchen-space/value'), living=offer.findtext('living-space/value'))
    if not len(data['lots']) == len(ads) == len(offers) == len(lots) or not ads:
        raise ValueError('Incomplete mapping')
    return data

if __name__ == '__main__':
    data = seed(*sys.argv[1:])
    Path(__file__).with_name('assets').joinpath('orion-yrl.json').write_text(
        json.dumps(data, ensure_ascii=False, indent=2) + '\n', encoding='utf8')
