import { boardColorsDark, boardColorsWithStripe } from './shared-styles';

import type { TileCatalog } from '@/app/components/tiles/tile-catalog';

import SwitchCrossover2Square from '@/app/assets/switches/SwitchCrossover2Square';
import SwitchCrossoverNOOCP2Square from '@/app/assets/switches/SwitchCrossoverNOOCP2Square';
import SwitchExtended6Square from '@/app/assets/switches/SwitchExtended6Square';
import SwitchExtendedNOOCP6Square from '@/app/assets/switches/SwitchExtendedNOOCP6Square';
import SwitchSingle2Square from '@/app/assets/switches/SwitchSingle2Square';
import SwitchSingleExtended6Square from '@/app/assets/switches/SwitchSingleExtended6Square';
import SwitchSingleExtendedNOOCP6Square from '@/app/assets/switches/SwitchSingleExtendedNOOCP6Square';
import SwitchSingleMega12Square from '@/app/assets/switches/SwitchSingleMega12Square';
import SwitchSingleMegaNOOCP12Square from '@/app/assets/switches/SwitchSingleMegaNOOCP12Square';
import SwitchSingleNOOCP2Square from '@/app/assets/switches/SwitchSingleNOOCP2Square';

export const switchTiles: TileCatalog = {
  singleMegaSwitchNoOcp: {
    component: SwitchSingleMegaNOOCP12Square,
    space: { x: 3, y: 4 },
    usedSpace: [
      [0, 0],
      [0, 1],
      [1, 1],
      [1, 2],
      [2, 2],
      [2, 3],
    ],
    traversable: false,
    staticStyles: { ...boardColorsDark, ...boardColorsWithStripe },
    texts: { bottomswitchtext: { fill: '#000000', size: '10px', text: '1' } },
  },
  singleMegaSwitch: {
    component: SwitchSingleMega12Square,
    space: { x: 3, y: 4 },
    usedSpace: [
      [0, 0],
      [0, 1],
      [1, 1],
      [1, 2],
      [2, 2],
      [2, 3],
    ],
    // Same switch as singleExtendedSwitch, with its bottom connection one cell farther right/down.
    traversable: {
      blTbr: { '1,3': '3,3', '3,3': '1,3' },
      blTtr: { '3,3': '-1,0', '-1,0': '3,3' },
    },
    groups: {
      occupation: {
        states: ['default', 'setting', 'blTbr', 'blTtr'],
        defaultState: 'default',
        variants: { blTbr: ['occupied', 'reserved'], blTtr: ['occupied', 'reserved'] },
      },
    },
    staticStyles: { ...boardColorsDark, ...boardColorsWithStripe },
    texts: { bottomswitchtext: { fill: '#000000', size: '10px', text: '1' } },
  },
  crossoverSwitchNoOcp: {
    component: SwitchCrossoverNOOCP2Square,
    space: { x: 1, y: 2 },
    usedSpace: [
      [0, 0],
      [0, 1],
    ],
    traversable: false,
    staticStyles: {
      ...boardColorsDark,
      ...boardColorsWithStripe,
    },
    texts: {
      topswitchtext: {
        fill: '#000000',
        size: '10px',
        text: 'Top Switch Text',
      },
      bottomswitchtext: {
        fill: '#000000',
        size: '10px',
        text: 'Bottom Switch Text',
      },
    },
  },

  crossoverSwitch: {
    component: SwitchCrossover2Square,
    space: { x: 1, y: 2 },
    usedSpace: [
      [0, 0],
      [0, 1],
    ],
    traversable: {
      tlTtrAblTbr: {
        '1,0': '-1,0',
        '-1,0': '1,0',
        '1,1': '-1,1',
        '-1,1': '1,1',
      },
      b: {
        '1,1': '-1,1',
        '-1,1': '1,1',
      },
      t: {
        '1,0': '-1,0',
        '-1,0': '1,0',
      },
      blTtr: {
        '-1,1': '1,0',
        '1,0': '-1,1',
      },
    },
    groups: {
      occupation: {
        states: ['default', 'setting', 'tlTtrAblTbr', 'blTtr', 'b', 't'],
        defaultState: 'default',
      },
    },
    staticStyles: {
      ...boardColorsDark,
      ...boardColorsWithStripe,
    },
    texts: {
      topswitchtext: {
        fill: '#000000',
        size: '10px',
        text: 'Top Switch Text',
      },
      bottomswitchtext: {
        fill: '#000000',
        size: '10px',
        text: 'Bottom Switch Text',
      },
    },
  },

  extendedSwitchNoOcp: {
    component: SwitchExtendedNOOCP6Square,
    space: { x: 2, y: 3 },
    usedSpace: [
      [0, 1],
      [0, 2],
      [1, 0],
      [1, 1],
    ],
    traversable: false,
    staticStyles: {
      ...boardColorsDark,
      ...boardColorsWithStripe,
    },
    texts: {
      bottomswitchtext: {
        fill: '#000000',
        size: '10px',
        text: 'Lower Switch Text',
      },
      topswitchtext: {
        fill: '#000000',
        size: '10px',
        text: 'Upper Switch Text',
      },
    },
  },

  extendedSwitch: {
    component: SwitchExtended6Square,
    space: { x: 2, y: 3 },
    usedSpace: [
      [0, 1],
      [0, 2],
      [1, 0],
      [1, 1],
    ],
    traversable: {
      blTbr: {
        '-1,2': '1,2',
        '1,2': '-1,2',
      },
      blTtr: {
        '-1,2': '2,0',
        '2,0': '-1,2',
      },
      blTmr: {
        '-1,2': '2,1',
        '2,1': '-1,2',
      },
    },
    groups: {
      occupation: {
        states: ['default', 'setting', 'blTbr', 'blTtr', 'blTmr'],
        defaultState: 'default',
      },
    },
    staticStyles: {
      ...boardColorsDark,
      ...boardColorsWithStripe,
    },
    texts: {
      bottomswitchtext: {
        fill: '#000000',
        size: '10px',
        text: 'Lower Switch Text',
      },
      topswitchtext: {
        fill: '#000000',
        size: '10px',
        text: 'Upper Switch Text',
      },
    },
  },

  singleExtendedSwitchNoOcp: {
    component: SwitchSingleExtendedNOOCP6Square,
    space: { x: 2, y: 3 },
    usedSpace: [
      [0, 0],
      [0, 1],
      [1, 1],
      [1, 2],
    ],
    traversable: false,
    staticStyles: { ...boardColorsDark, ...boardColorsWithStripe },
    texts: {
      bottomswitchtext: {
        fill: '#000000',
        size: '10px',
        text: 'Lower Switch Text',
      },
    },
  },

  singleExtendedSwitch: {
    component: SwitchSingleExtended6Square,
    space: { x: 2, y: 3 },
    usedSpace: [
      [0, 0],
      [0, 1],
      [1, 1],
      [1, 2],
    ],
    // The source SVG is the mirrored extended-switch orientation.
    traversable: {
      blTbr: {
        '0,2': '2,2',
        '2,2': '0,2',
      },
      blTtr: {
        '2,2': '-1,0',
        '-1,0': '2,2',
      },
    },
    groups: {
      occupation: {
        states: ['default', 'setting', 'blTbr', 'blTtr'],
        defaultState: 'default',
        variants: {
          blTbr: ['occupied', 'reserved'],
          blTtr: ['occupied', 'reserved'],
        },
      },
    },
    staticStyles: { ...boardColorsDark, ...boardColorsWithStripe },
    texts: {
      bottomswitchtext: {
        fill: '#000000',
        size: '10px',
        text: 'Lower Switch Text',
      },
    },
  },

  singleSwitchNoOcp: {
    component: SwitchSingleNOOCP2Square,
    space: { x: 1, y: 2 },
    usedSpace: [
      [0, 0],
      [0, 1],
    ],
    traversable: false,
    staticStyles: {
      ...boardColorsDark,
      ...boardColorsWithStripe,
    },
    texts: {
      text: {
        fill: '#000000',
        size: '10px',
        text: 'Text',
      },
    },
  },

  singleSwitch: {
    component: SwitchSingle2Square,
    space: { x: 1, y: 2 },
    usedSpace: [
      [0, 0],
      [0, 1],
    ],
    traversable: {
      blTbr: {
        '-1,1': '1,1',
        '1,1': '-1,1',
      },
      blTtr: {
        '-1,1': '1,0',
        '1,0': '-1,1',
      },
    },
    groups: {
      occupation: {
        states: ['default', 'setting', 'blTbr', 'blTtr', 't'],
        defaultState: 'default',
      },
    },
    staticStyles: {
      ...boardColorsDark,
      ...boardColorsWithStripe,
    },
    texts: {
      text: {
        fill: '#000000',
        size: '10px',
        text: 'Text',
      },
    },
  },
};
