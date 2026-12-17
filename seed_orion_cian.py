"""Build the independent Cian ID crosswalk from Orion's verified source snapshots."""
import json
import sys
from pathlib import Path
from seed_orion_yrl import read, unique


def seed(avito, cian):
    ads = unique(read(avito).findall('Ad'), lambda ad: ad.findtext('ApartmentNumber'))
    source = read(cian)
    if source.tag != 'feed' or source.findtext('feed_version') != '2':
        raise ValueError('Expected Cian v2 XML')
    lots = unique(source.findall('object'), lambda lot: lot.findtext('ExternalId'))
    data = {'sections': {}, 'lots': {}}
    for key, lot in lots.items():
        number = lot.findtext('JKSchema/House/Flat/FlatNumber')
        ad = ads[number]
        plan = lot.findtext('LayoutPhoto/FullUrl')
        section = lot.findtext('JKSchema/House/Name')
        if not (section and plan and plan in [n.get('url') for n in ad.findall('Images/Image')]
                and ad.findtext('Floor') == lot.findtext('FloorNumber')
                and float(ad.findtext('Square')) == float(lot.findtext('TotalArea'))
                and lot.findtext('Category') == 'newBuildingFlatSale'
                and lot.findtext('JKSchema/Name') == 'Орион'):
            raise ValueError('Cannot verify Cian lot ' + key)
        house = lot.findtext('JKSchema/House/Id', '')
        if data['sections'].setdefault(section, house) != house:
            raise ValueError(section)
        data['lots'][ad.findtext('Id')] = dict(id=key, number=number, section=section, plan=plan,
            kitchen=lot.findtext('KitchenArea',''), living=lot.findtext('LivingArea',''),
            loggias=lot.findtext('LoggiasCount',''), balconies=lot.findtext('BalconiesCount',''))
    if not len(data['lots']) == len(ads) == len(lots) or not ads:
        raise ValueError('Incomplete mapping')
    return data


if __name__ == '__main__':
    data = seed(*sys.argv[1:])
    Path(__file__).with_name('assets').joinpath('orion-cian.json').write_text(
        json.dumps(data, ensure_ascii=False, indent=2) + '\n', encoding='utf8')
