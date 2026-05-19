const con2 = require('../config/databaseFront');

const columnList = (data) => Object.keys(data);

const insertSql = (table, data) => {
    const columns = columnList(data);
    const placeholders = columns.map(() => '?').join(', ');
    const query = `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${placeholders}) RETURNING id`;
    return { query, params: columns.map((column) => data[column]) };
};

const updateSql = (table, id, data, col = 'id') => {
    const columns = columnList(data);
    const setSql = columns.map((column) => `${column} = ?`).join(', ');
    const query = `UPDATE ${table} SET ${setSql} WHERE ${col} = ?`;
    return { query, params: [...columns.map((column) => data[column]), id] };
};

const executeQueryDbFront = (query, params) => {
    return new Promise((resolve, reject) => {
        const finalQuery = con2.query(query, params, (err, results) => {
            if (err) {
                reject(err);
            } else {    
                resolve(results);
            }
        });
        // console.log(finalQuery.sql);
    });
};

const insertRecordDbFront = async (table, data) => {
    const { query, params } = insertSql(table, data);
    try {
        const result = await executeQueryDbFront(query, params);
        return result.insertId || result[0]?.id;
        // return 'Record inserted successfully.';
    } catch (error) {
        throw error;
    }
};
const insertRecordWithColumnDbFront = async (table, columns, data) => {
    const rows = Array.isArray(data?.[0]) ? data : [data];
    const columnCount = String(columns).split(',').length;
    const placeholders = rows.map(() => `(${Array.from({ length: columnCount }, () => '?').join(', ')})`).join(', ');
    const query = `INSERT INTO ${table} (${columns}) VALUES ${placeholders} RETURNING id`;
    try {
        const result = await executeQueryDbFront(query, rows.flat());
        return result.insertId || result[0]?.id;
    } catch (error) {
        throw error;
    }
};

const updateRecordDbFront = async (table, id, updatedData, col = `id`) => {
    const { query, params } = updateSql(table, id, updatedData, col);
    //console.log(query);
    try {
        const result = await executeQueryDbFront(query, params);
        return result.affectedRows;
    } catch (error) {
        throw error;
    }
};


const deleteRecordDbFront = async (table, id, col = `id`, options = {}) => {
    let query = `DELETE FROM ${table} WHERE ${col} = ?`;
    if (options?.wh_statement) {
        query += ` ${options.wh_statement}`;
    }
    try {
        const result = await executeQueryDbFront(query, id);
        return result.affectedRows;
    } catch (error) {
        throw error;
    }
};

const getRecordDbFront = async (table, options) => {

    const sql_select = (options?.selectColumns) ? options.selectColumns : "*";
    let query = `SELECT ${sql_select} FROM ${table} WHERE 1`
    if (options?.where) {
        query += " AND ";
        const whcon = Object.entries(options.where).map(([key, val]) => {
            if (Array.isArray(options.where[key])) {
                return `${key} IN (${val})`;
                //conditions.push(`${key} IN (${val})`);
            } else {
                return `${key} = '${val}'`;
                //conditions.push(`${key} = ${val}`);
            }
        }).join(' AND ');
        query += whcon;
    }
    if (options?.wh_statement) {
        query += ` AND ${options.wh_statement}`;
    }
    if (options?.or_where) {
        query += ' AND (';
        const orwhcon = Object.entries(options.or_where).map(([key, val]) => {
            if (Array.isArray(options.or_where[key])) {
                return `${key} IN ('${val}')`;
            } else {
                return `${key} = '${val}'`;
            }
        }).join(' OR ');
        query += orwhcon;
        query += ')';
    }
    if (options?.like && options.like?.value) {
        query += ` AND ${options.like.column} LIKE '%${options.like.value}%'`;
    }
    if (options?.or_like && options.or_like?.value) {
        query += ' AND (';
        const orLike = options.or_like.searchColumns
            .map((column) => `${column} LIKE '%${options.or_like.value}%'`)
            .join(' OR ');
        query += orLike;
        query += ')';
    }
    if (options?.where_not_in) {
        query += ` AND ${options.where_not_in.column} NOT IN ${where_not_in.value}`;
    }
    if (options?.groupBy) {
        query += ` GROUP BY ${options.groupBy}`;
    }

    if (options?.sorting && options.sorting?.order) {
        query += ` ORDER BY ${options.sorting.column} ${options.sorting.order}`;
    } else {
        query += ` ORDER BY id DESC`;
    }

    if (options?.limit && options.start) {
        query += ` LIMIT ${options.start}, ${options.limit}`;
    }
    if (options?.limit) {
        query += ` LIMIT ${options.limit}`;
    }
    // console.log(query);
    try {
        const results = await executeQueryDbFront(query);
        if (options?.onerow) {
            return (results[0]) ? results[0] : {};
        } else {
            return results;
        }
    } catch (error) {
        throw error;
    }
};

const getRecordByIdDbFront = async (table, id, options) => {
    let query = (options?.selectColumns != undefined) ?
        `SELECT ${options.selectColumns} FROM ${table}`
        : `SELECT * FROM ${table}`
    query += ` WHERE id = ?`;
    if (options?.wh_statement) {
        query += ` ${options.wh_statement}`;
    }
    const params = [id];

    try {
        const results = await executeQueryDbFront(query, params);
        return (results[0]) ? results[0] : {};
    } catch (error) {
        throw error;
    }
};

module.exports = {
    executeQueryDbFront,
    insertRecordDbFront,
    insertRecordWithColumnDbFront,
    updateRecordDbFront,
    deleteRecordDbFront,
    getRecordDbFront,
    getRecordByIdDbFront,
}
