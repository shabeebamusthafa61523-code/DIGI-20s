import mongoose from 'mongoose';
import dotenv from 'dotenv';
import bcrypt from 'bcryptjs';
import User from './src/models/user.model.js';
import Designation from './src/models/designation.model.js';
import Department from './src/modules/departments/department.model.js';
import { ensureMasterBootstrap } from './src/services/masterBootstrap.service.js';
import { upsertTenantUserLookup } from './src/services/tenantSync.service.js';

dotenv.config();

async function run() {
  try {
    const mongoUri = process.env.DATABASE_URL || process.env.MONGO_URI || process.env.MONGODB_URI || 'mongodb+srv://shabeeba:9995982324@cluster0.i23tzbf.mongodb.net/digicrm20s?appName=Cluster0';
    console.log('Connecting to MongoDB at:', mongoUri);
    await mongoose.connect(mongoUri);
    console.log('✅ Connected to MongoDB successfully!');

    // 1. Seed Default Designations if none exist
    const desCount = await Designation.countDocuments();
    if (desCount === 0) {
      const defaultDesignations = [
        "Super Admin",
        "Admin",
        "Manager",
        "HR Manager",
        "Graphic Designer",
        "Digital Marketer",
        "React Developer",
        "Node Developer",
        "Flutter Developer",
        "Fullstack"
      ];
      await Designation.insertMany(defaultDesignations.map(name => ({ name, isActive: true })));
      console.log('🌱 Seeded default designations.');
    }

    // 2. Seed Default Departments if none exist
    const deptCount = await Department.countDocuments();
    if (deptCount === 0) {
      const defaultDepartments = [
        { name: "HR & Admin", code: "HR" },
        { name: "Marketing", code: "MKT" },
        { name: "Development", code: "DEV" },
        { name: "Designing", code: "DSN" }
      ];
      await Department.insertMany(defaultDepartments.map(d => ({
        name: d.name,
        code: d.code,
        status: true
      })));
      console.log('🌱 Seeded default departments.');
    }

    const hrDept = await Department.findOne({ code: 'HR' });
    const mktDept = await Department.findOne({ code: 'MKT' });
    const dsnDept = await Department.findOne({ code: 'DSN' });
    const adminDesig = await Designation.findOne({ name: 'Admin' });
    const superAdminDesig = await Designation.findOne({ name: 'Super Admin' });
    const marketerDesig = await Designation.findOne({ name: 'Digital Marketer' });
    const designerDesig = await Designation.findOne({ name: 'Graphic Designer' });

    // 3. Seed / Update Super Admin
    const superAdminEmail = 'superadmin@gmail.com';
    const superAdminPasswordPlain = 'SuperAdmin@123';
    const superAdminHash = await bcrypt.hash(superAdminPasswordPlain, 10);

    let superAdmin = await User.findOne({ email: superAdminEmail });
    if (!superAdmin) {
      superAdmin = new User({
        name: 'Super Admin',
        email: superAdminEmail,
        phone: '9999999999',
        role: 'superadmin',
        role_id: '0',
        isSuperAdmin: true,
        password: superAdminHash,
        passwordHash: superAdminHash,
        status: 'active',
        isActive: true,
        department: hrDept ? hrDept.name : 'HR & Admin',
        departmentId: hrDept ? hrDept._id : undefined,
        designation: superAdminDesig ? superAdminDesig.name : 'Super Admin',
        designationId: superAdminDesig ? superAdminDesig._id : undefined,
        permissions: []
      });
      await superAdmin.save();
      console.log('✨ Created NEW dedicated Super Admin account.');
    } else {
      superAdmin.name = 'Super Admin';
      superAdmin.isSuperAdmin = true;
      superAdmin.role = 'superadmin';
      superAdmin.role_id = '0';
      superAdmin.password = superAdminHash;
      superAdmin.passwordHash = superAdminHash;
      superAdmin.status = 'active';
      superAdmin.isActive = true;
      if (hrDept && !superAdmin.departmentId) superAdmin.departmentId = hrDept._id;
      if (superAdminDesig && !superAdmin.designationId) superAdmin.designationId = superAdminDesig._id;
      await superAdmin.save();
      console.log('✨ Updated existing Super Admin credentials.');
    }

    // 4. Seed / Update Admin
    const adminEmail = 'admin@gmail.com';
    const adminPasswordPlain = 'Admin@123';
    const adminHash = await bcrypt.hash(adminPasswordPlain, 10);

    let admin = await User.findOne({ email: adminEmail });
    if (!admin) {
      admin = new User({
        name: 'Admin',
        email: adminEmail,
        phone: '9876543210',
        role: 'admin',
        role_id: '2',
        isSuperAdmin: false,
        password: adminHash,
        passwordHash: adminHash,
        status: 'active',
        isActive: true,
        department: hrDept ? hrDept.name : 'HR & Admin',
        departmentId: hrDept ? hrDept._id : undefined,
        designation: adminDesig ? adminDesig.name : 'Admin',
        designationId: adminDesig ? adminDesig._id : undefined,
        permissions: []
      });
      await admin.save();
      console.log('✨ Created NEW dedicated Admin account.');
    } else {
      admin.name = 'Admin';
      admin.isSuperAdmin = false;
      admin.role = 'admin';
      admin.role_id = '2';
      admin.password = adminHash;
      admin.passwordHash = adminHash;
      admin.status = 'active';
      admin.isActive = true;
      if (hrDept && !admin.departmentId) admin.departmentId = hrDept._id;
      if (adminDesig && !admin.designationId) admin.designationId = adminDesig._id;
      await admin.save();
      console.log('✨ Updated existing Admin credentials.');
    }

    // 5. Seed / Update Digital Marketer
    const marketerEmail = 'marketer@gmail.com';
    const marketerPasswordPlain = 'Marketer@123';
    const marketerHash = await bcrypt.hash(marketerPasswordPlain, 10);

    let marketer = await User.findOne({ email: marketerEmail });
    if (!marketer) {
      marketer = new User({
        name: 'Digital Marketer',
        email: marketerEmail,
        phone: '9876543211',
        role: 'employee',
        role_id: '3',
        isSuperAdmin: false,
        password: marketerHash,
        passwordHash: marketerHash,
        status: 'active',
        isActive: true,
        department: mktDept ? mktDept.name : 'Marketing',
        departmentId: mktDept ? mktDept._id : undefined,
        designation: marketerDesig ? marketerDesig.name : 'Digital Marketer',
        designationId: marketerDesig ? marketerDesig._id : undefined,
        permissions: []
      });
      await marketer.save();
      console.log('✨ Created NEW Digital Marketer account.');
    } else {
      marketer.name = 'Digital Marketer';
      marketer.isSuperAdmin = false;
      marketer.role = 'employee';
      marketer.role_id = '3';
      marketer.password = marketerHash;
      marketer.passwordHash = marketerHash;
      marketer.status = 'active';
      marketer.isActive = true;
      marketer.department = mktDept ? mktDept.name : 'Marketing';
      if (mktDept) marketer.departmentId = mktDept._id;
      marketer.designation = marketerDesig ? marketerDesig.name : 'Digital Marketer';
      if (marketerDesig) marketer.designationId = marketerDesig._id;
      await marketer.save();
      console.log('✨ Updated existing Digital Marketer credentials.');
    }

    // 6. Seed / Update Graphic Designer
    const designerEmail = 'designer@gmail.com';
    const designerPasswordPlain = 'Designer@123';
    const designerHash = await bcrypt.hash(designerPasswordPlain, 10);

    let designer = await User.findOne({ email: designerEmail });
    if (!designer) {
      designer = new User({
        name: 'Graphic Designer',
        email: designerEmail,
        phone: '9876543212',
        role: 'employee',
        role_id: '3',
        isSuperAdmin: false,
        password: designerHash,
        passwordHash: designerHash,
        status: 'active',
        isActive: true,
        department: dsnDept ? dsnDept.name : 'Designing',
        departmentId: dsnDept ? dsnDept._id : undefined,
        designation: designerDesig ? designerDesig.name : 'Graphic Designer',
        designationId: designerDesig ? designerDesig._id : undefined,
        permissions: []
      });
      await designer.save();
      console.log('✨ Created NEW Graphic Designer account.');
    } else {
      designer.name = 'Graphic Designer';
      designer.isSuperAdmin = false;
      designer.role = 'employee';
      designer.role_id = '3';
      designer.password = designerHash;
      designer.passwordHash = designerHash;
      designer.status = 'active';
      designer.isActive = true;
      designer.department = dsnDept ? dsnDept.name : 'Designing';
      if (dsnDept) designer.departmentId = dsnDept._id;
      designer.designation = designerDesig ? designerDesig.name : 'Graphic Designer';
      if (designerDesig) designer.designationId = designerDesig._id;
      await designer.save();
      console.log('✨ Updated existing Graphic Designer credentials.');
    }

    // Sync digi_master Organization, PlatformUser, and TenantUserLookup
    const defaultOrg = await ensureMasterBootstrap();
    if (defaultOrg) {
      await upsertTenantUserLookup(admin, defaultOrg);
      await upsertTenantUserLookup(marketer, defaultOrg);
      await upsertTenantUserLookup(designer, defaultOrg);
    }

    console.log('\n======================================================');
    console.log('✅ DATABASE SEEDING COMPLETED SUCCESSFULLY!');
    console.log('------------------------------------------------------');
    console.log('👑 SUPER ADMIN CREDENTIALS:');
    console.log(`   Email:    ${superAdminEmail}`);
    console.log(`   Password: ${superAdminPasswordPlain}`);
    console.log(`   Role:     superadmin (role_id: 0)`);
    console.log('------------------------------------------------------');
    console.log('🛡️  ADMIN CREDENTIALS:');
    console.log(`   Email:    ${adminEmail}`);
    console.log(`   Password: ${adminPasswordPlain}`);
    console.log(`   Role:     admin (role_id: 2)`);
    console.log('------------------------------------------------------');
    console.log('📣 DIGITAL MARKETER CREDENTIALS:');
    console.log(`   Email:    ${marketerEmail}`);
    console.log(`   Password: ${marketerPasswordPlain}`);
    console.log(`   Role:     employee (role_id: 3 | Dept: Marketing)`);
    console.log('------------------------------------------------------');
    console.log('🎨 GRAPHIC DESIGNER CREDENTIALS:');
    console.log(`   Email:    ${designerEmail}`);
    console.log(`   Password: ${designerPasswordPlain}`);
    console.log(`   Role:     employee (role_id: 3 | Dept: Designing)`);
    console.log('======================================================\n');

    await mongoose.disconnect();
    process.exit(0);
  } catch (err) {
    console.error('❌ Error seeding credentials:', err);
    process.exit(1);
  }
}

run();
