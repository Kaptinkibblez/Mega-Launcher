// Synthetic save fixtures that mirror the real formats' structure.
import { strToU8, zipSync } from 'fflate';

export const EU4_GAMESTATE = `EU4txt
date=1600.3.14
save_game="autosave.eu4"
player="SWE"
displayed_country_name="Sweden"
savegame_version={
	first=1
	second=37
	third=2
	forth=0
	name="Inheritance"
}
map_area_data{
	1={ state={ area=uppland_area } }
}
countries={
	REB={
		prestige=0.000
	}
	DAN={
		prestige=12.500
		treasury=100.000
	}
	SWE={
		colors={
			map_color={ 26 66 111 }
			country_color={ 26 66 111 }
		}
		government_rank=2
		prestige=67.250
		stability=2.000
		treasury=812.430
		estimated_monthly_income=14.221
		inflation=1.500
		legitimacy=100.000
		army_tradition=42.100
		manpower=31.230
		max_manpower=45.000
		development=612.000
		raw_development=598.000
		num_of_cities=41
		technology={
			adm_tech=17
			dip_tech=16
			mil_tech=18
		}
		army={
			id={ id=1 type=54 }
			name="1st Army"
			regiment={ id={ id=2 type=54 } name="Uppland Regiment" }
			regiment={ id={ id=3 type=54 } name="Svea Regiment" }
		}
		army={
			name="2nd Army"
			regiment={ name="Finnish Regiment" }
		}
		navy={
			ship={ name="Vasa" }
		}
		history={
			1450.1.1={ monarch={ name="Karl" } }
		}
	}
}
}
active_war={ name="Unbalanced brace above should be ignored" }
`;

export const EU4_META = `EU4txt
date=1600.3.14
player="SWE"
displayed_country_name="Sweden"
`;

export function eu4Zip(): Uint8Array {
  return zipSync({ meta: strToU8(EU4_META), gamestate: strToU8(EU4_GAMESTATE), ai: strToU8('EU4txt\n') });
}

export const CK3_META = `meta_data={
	save_game_version=3
	version="1.12.4"
	meta_date=1180.6.2
	meta_player_name="Valdemar"
	meta_title_name="Kingdom of Denmark"
	meta_house_name="Estridsen"
	meta_coat_of_arms={
		pattern="pattern_vertical_split_01.dds"
		color1="red"
		color2=rgb { 240 240 240 }
		colored_emblem={
			texture="ce_lion.dds"
			color1="yellow"
			instance={ position={ 0.5 0.45 } scale={ 0.6 0.6 } }
		}
	}
	meta_house_coat_of_arms={
		pattern="pattern_solid.dds"
		color1="blue"
		colored_emblem={ texture="ce_crown.dds" color1="yellow" }
	}
}
`;

export const CK3_GAMESTATE = `${CK3_META}
date=1180.6.2
played_character={
	name="Valdemar"
	character=16
	player=0
}
landed_titles={
	dynamic_index=200
	landed_titles={
		5={ key="k_denmark" name="Denmark" }
		7={ key="d_sjaelland" name="Sjælland" }
	}
}
living={
	3={ first_name="Someone" }
	16={
		first_name="Valdemar"
		skill={ 9 14 11 6 8 12 }
		alive_data={
			gold=354.2
			prestige={ currency=1203.5 accumulated=5400 level=3 }
			piety={ currency=230 accumulated=800 }
		}
		landed_data={
			domain={ 5 7 }
		}
	}
}
`;

export function ck3Compressed(): Uint8Array {
  const header = strToU8('SAV010302a1b2c3d400000000\n');
  const zip = zipSync({ gamestate: strToU8(CK3_GAMESTATE) });
  const meta = strToU8(CK3_META);
  const out = new Uint8Array(header.length + meta.length + zip.length);
  out.set(header, 0);
  out.set(meta, header.length);
  out.set(zip, header.length + meta.length);
  return out;
}

export function ck3Plain(): Uint8Array {
  return strToU8('SAV010000a1b2c3d400000000\n' + CK3_GAMESTATE);
}

export const HOI4_GAMESTATE = `HOI4txt
player="GER"
date="1939.9.1.12"
version="Hearts of Iron IV v1.14.2"
countries={
	ENG={ political_power=50 }
	GER={
		politics={ ruling_party=fascism elections_allowed=no }
		political_power=187.5
		stability=0.72
		war_support=0.85
		research_slot=5
		command_power=40.0
		technology={
			infantry_weapons={ level=1 research_points=0 }
			infantry_weapons1={ level=1 research_points=0 }
			tech_engineers={ level=1 research_points=0 }
		}
		units={
			division={ name="1. Infanterie-Division" }
			division={ name="2. Infanterie-Division" }
			division={ name="1. Panzer-Division" }
		}
	}
}
states={
	64={ owner="GER" buildings={ industrial_complex={ level=6 } arms_factory={ level=4 } } }
	65={ owner="GER" buildings={ industrial_complex={ level=2 } dockyard={ level=3 } } }
	66={ owner="FRA" buildings={ industrial_complex={ level=9 } } }
}
`;

export function binaryEu4(): Uint8Array {
  const b = new Uint8Array(8192);
  b.set(strToU8('EU4bin'), 0);
  for (let i = 6; i < b.length; i++) b[i] = (i * 7) % 256;
  return b;
}
