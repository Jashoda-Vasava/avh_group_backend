const { DBAVH, DBAVHADMIN } = require("../config/constant");

module.exports = {
	//getHspDBName:`${DBHSP}36.`,
	getHspDBName: (avh_id) => {
		const db_name = `${DBAVH}${avh_id}.`;
		return db_name;
	},

		getHspDBADMINName: () => {
		const db_name = `${DBAVHADMIN}`;
		return db_name;
	},

}
