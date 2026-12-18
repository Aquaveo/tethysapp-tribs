"""The EPSG code of a spatial reference spelled out as WKT, such as the ``.prj`` file of a shapefile, so that the
project editor's upload dialogs can pre-select the spatial reference of the files chosen."""
from pyproj import CRS
from pyproj.exceptions import CRSError

# A .prj file holds one WKT string of a few hundred characters; anything far larger is not one
MAX_WKT_CHARS = 16 * 1024


def resolve_wkt_to_srid(wkt):
    """The EPSG code and name of the spatial reference ``wkt`` spells out.

    The match is pyproj's at its default confidence (70): an ESRI .prj names its spatial reference in its own words
    (``payson.prj`` says "UTM Zone 12, Northern Hemisphere" for EPSG:26912), so an exact match (100) finds none,
    and a low one matches spatial references that are not the same.

    Returns:
        tuple: ``(srid, name)``, e.g. ``(26912, 'NAD83 / UTM zone 12N')``; ``(None, None)`` when the WKT cannot be
        read or matches no EPSG code (a custom projection).
    """
    try:
        srid = CRS.from_wkt(wkt).to_epsg()
        if srid is None:
            return None, None
        return srid, CRS.from_epsg(srid).name
    except CRSError:
        return None, None
