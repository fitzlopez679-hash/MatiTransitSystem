const path = require('path');
const crypto = require('crypto');
const fs = require('fs');
const { DatabaseSync } = require('node:sqlite');
const bcrypt = require('bcryptjs');
  
const db = new DatabaseSync(path.resolve(process.env.DB_FILE || 'mati.db'));
db.exec('PRAGMA foreign_keys=ON;');
db.exec(fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8'));

const ensureColumn = (table, column, definition) => {
  if (!db.prepare(`PRAGMA table_info(${table})`).all().some(x => x.name === column))
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
};
ensureColumn('transportassoc', 'service_areas', "TEXT NOT NULL DEFAULT '[]'");
ensureColumn('driver', 'driver_available', 'INTEGER NOT NULL DEFAULT 0 CHECK (driver_available IN (0, 1))');
ensureColumn('driver', 'driver_profile_photo', 'TEXT');

const coverage = [
  { region: 'North', number: 'NORTH', areas: ['Taguibo', 'Tagbinonga', 'Tagabakid', 'Mayo', 'Don Salvador Lopez Sr.', 'Buso'] },
  { region: 'Central', number: 'CENTRAL', areas: ['Central', 'Sainz', 'Matiao', 'Don Martin Marundan', 'Don Enrique Lopez'] },
  { region: 'West', number: 'WEST', areas: ['Sanghay', 'Culian', 'Libudon', 'Danao', 'Dawan', 'Mamali', 'Badas'] },
  { region: 'South and Coastal', number: 'SOUTH', areas: ['Dahican', 'Bobon', 'Lawigan', 'Tamisan', 'Macambol', 'Cabuaya', 'Luban', 'Lanca'] }
];
const driverGroups = ['NORTH', 'NORTH', 'CENTRAL', 'WEST', 'SOUTH'];

const insertUser = db.prepare('INSERT INTO user(user_name,user_password,user_email) VALUES(?,?,?)');
const insertOperator = db.prepare(`INSERT INTO operator
  (operator_user_id,operator_assoc_id,operator_name,registration_status) VALUES(?,?,?,'approved')`);
const insertDriver = db.prepare(`INSERT INTO driver
  (driver_user_id,driver_operator_id,driver_status,driver_available) VALUES(?,?,'active',1)`);
const findUser = db.prepare('SELECT user_id FROM user WHERE user_email=?');
const findDriver = db.prepare('SELECT driver_id,driver_operator_id FROM driver WHERE driver_user_id=?');
const updateOperator = db.prepare(`UPDATE operator SET operator_assoc_id=?,registration_status='approved'
  WHERE operator_id=? AND operator_user_id=?`);
const upsertAssociation = db.prepare(`INSERT INTO transportassoc
  (assoc_name,assoc_number,service_areas,registration_status) VALUES(?,?,?,'active')
  ON CONFLICT(assoc_number) DO UPDATE SET assoc_name=excluded.assoc_name,
    service_areas=excluded.service_areas,registration_status='active'`);
const getAssociation = db.prepare('SELECT assoc_id FROM transportassoc WHERE assoc_number=?');

const created = [];
db.exec('BEGIN IMMEDIATE');
try {
  const associationIds = new Map();
  for (const group of coverage) {
    upsertAssociation.run(`DEMO TODA - ${group.region}`, `DEMO-${group.number}`, JSON.stringify(group.areas));
    associationIds.set(group.number, getAssociation.get(`DEMO-${group.number}`).assoc_id);
  }
  for (let index = 1; index <= driverGroups.length; index++) {
    const number = index.toString().padStart(2, '0');
    const email = `driver${number}@demo.matitransit.local`;
    const name = `Demo Driver ${number}`;
    const associationId = associationIds.get(driverGroups[index - 1]);
    const existing = findUser.get(email);
    if (existing) {
      const driver = findDriver.get(existing.user_id);
      if (!driver) throw new Error(`Account ${email} already exists but is not a driver.`);
      if (!driver.driver_operator_id
        || updateOperator.run(associationId, driver.driver_operator_id, existing.user_id).changes !== 1)
        throw new Error(`Could not assign ${email} to its demo TODA.`);
      continue;
    }
    const password = crypto.randomBytes(16).toString('base64url');
    const userId = Number(insertUser.run(name, bcrypt.hashSync(password, 10), email).lastInsertRowid);
    const operatorId = Number(insertOperator.run(userId, associationId, name).lastInsertRowid);
    insertDriver.run(userId, operatorId);
    created.push({ name, email, password });
  }
  db.exec('COMMIT');
} catch (error) {
  db.exec('ROLLBACK');
  db.close();
  throw error;
}

db.close();
console.log(JSON.stringify({ created: created.length, credentials: created }, null, 2));
