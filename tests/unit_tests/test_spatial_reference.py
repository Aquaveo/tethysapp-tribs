import pytest

from tethysapp.tribs.spatial_reference import resolve_wkt_to_srid

# The .prj of the payson shapefile in the tribs-adapter test files: ESRI's words for NAD83 / UTM zone 12N
PAYSON_PRJ = (
    'PROJCS["UTM Zone 12, Northern Hemisphere",GEOGCS["NAD83",DATUM["North_American_Datum_1983",SPHEROID["GRS 1980",'
    '6378137,298.257222101,AUTHORITY["EPSG","7019"]],AUTHORITY["EPSG","6269"]],PRIMEM["Greenwich",0],'
    'UNIT["Degree",0.0174532925199433]],PROJECTION["Transverse_Mercator"],PARAMETER["latitude_of_origin",0],'
    'PARAMETER["central_meridian",-111],PARAMETER["scale_factor",0.9996],PARAMETER["false_easting",500000],'
    'PARAMETER["false_northing",0],UNIT["Meter",1],AXIS["Easting",EAST],AXIS["Northing",NORTH]]'
)

# A transverse Mercator projection no EPSG code describes
CUSTOM_PRJ = (
    'PROJCS["custom",GEOGCS["x",DATUM["d",SPHEROID["s",6378137,298.257]],PRIMEM["G",0],'
    'UNIT["Degree",0.0174532925199433]],PROJECTION["Transverse_Mercator"],PARAMETER["False_Easting",123],'
    'PARAMETER["False_Northing",0],PARAMETER["Central_Meridian",-111.11],PARAMETER["Scale_Factor",0.9],'
    'PARAMETER["Latitude_Of_Origin",0],UNIT["Meter",1]]'
)


def test_an_esri_prj_resolves_to_its_epsg_code():
    assert resolve_wkt_to_srid(PAYSON_PRJ) == (26912, 'NAD83 / UTM zone 12N')


@pytest.mark.parametrize('wkt', [CUSTOM_PRJ, 'not WKT', ''])
def test_wkt_that_names_no_epsg_code_resolves_to_none(wkt):
    assert resolve_wkt_to_srid(wkt) == (None, None)
