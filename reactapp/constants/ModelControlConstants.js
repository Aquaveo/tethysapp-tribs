export const READ_ONLY_KEYS = [
  "OPTEVAPOTRANS",
  "OPTRADSHELT",
  "OPTINTERCEPT",
  "OPTLUINTERP",
  "GFLUXOPTION",
  "STARTDATE",
  "TIMESTEP",
  "GWSTEP",
  "METSTEP",
  "OPINTRVL",
];

// Read-only fields the user can unlock, past this warning.
export const UNLOCKABLE_KEYS = {
  STARTDATE:
    "STARTDATE is locked because Run Simulation checks it against the rain and weather data: the run is refused " +
    "if it is before the data starts or after it ends. Only change it if you know what you are doing. " +
    "Clear it to start the run at the start of the data.",
};

// Option cards that offer only some of their values. tRIBS has nine mesh options; the app supports reading a mesh
// (1, what Generate TIN makes) and triangulating a points file (8). Decided with ASU, 2024-07-30.
export const OFFERED_OPTION_VALUES = {
  OPTMESHINPUT: [1, 8],
};

export const NON_RENDER_KEYS = [
  "INTSTORMMAX",
  "RAINSEARCH",
  "CHANNELWIDTHFILE",
  "TLINKE",
  "WIDTHINTERPOLATION",
  "CONVERTDATA",
  "OPTRUNON",
  "OPTRESERVOIR",
  "OPTPERCOLATION",
  "POINTFILENAME",
  "INPUTTIME",
  "ARCINFOFILENAME",
  "DEMFILE",
  "HYDROMETCONVERT",
  "GAUGECONVERT",
  "GAUGEBASENAME",
  "OUTHYDROEXTENSION",
  "RIBSHYDOUTPUT",
  "HYDRONODELIST",
  "OPTSPATIAL",
  "OPTINTERHYDRO",
  "OPTHEADER",
  "RESPOLYGONID",
  "RESDATA",
  "FORECASTMODE",
  "FORECASTLEADTIME",
  "FORECASTTIME",
  "FORECASTLENGTH",
  "FORECASTFILE",
  "CLIMATOLOGY",
  "RAINDISTRIBUTION",
  "STOCHASTICMODE",
  "PMEAN",
  "STDUR",
  "ISTDUR",
  "SEED",
  "PERIOD",
  "MAXPMEAN",
  "MAXSTDURMN",
  "MAXISTDURMN",
  "WEATHERTABLENAME",
  "PARALLELMODE",
  "GRAPHOPTION",
  "GRAPHFILE",
  "RESTARTDIR",
  "OPTVIZ",
  "OUTVIZFILENAME",
  
  // This section is for the tabs that have nothing in them
  "visualization",
  "resevoir_data",
  "stochastic_climate_forcing",
  "parallel",
  "rainfall_forecasting",
];
