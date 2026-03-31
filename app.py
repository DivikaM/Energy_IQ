from flask import Flask, render_template, request, redirect, url_for, session, jsonify
from flask_sqlalchemy import SQLAlchemy
from werkzeug.security import generate_password_hash, check_password_hash
from werkzeug.utils import secure_filename
from datetime import datetime, date, timedelta
import os, json

app = Flask(__name__)
app.secret_key = 'energyiq-secret-2026'
app.config['SQLALCHEMY_DATABASE_URI'] = 'sqlite:///database.db'
app.config['SQLALCHEMY_TRACK_MODIFICATIONS'] = False
app.config['UPLOAD_FOLDER'] = os.path.join('static', 'uploads')
app.config['MAX_CONTENT_LENGTH'] = 10 * 1024 * 1024

ALLOWED_EXTENSIONS = {'png', 'jpg', 'jpeg', 'pdf'}
os.makedirs(app.config['UPLOAD_FOLDER'], exist_ok=True)
import os
print("DB PATH:", os.path.abspath("database.db"))
db = SQLAlchemy(app)

# ─────────────────────────────────────────────────────────────────────────────
# MODELS
# All columns have nullable=True or default values to prevent OperationalError
# on existing databases. Never add NOT NULL columns without defaults.
# ─────────────────────────────────────────────────────────────────────────────

class User(db.Model):
    __tablename__ = 'user'
    id       = db.Column(db.Integer, primary_key=True)
    username = db.Column(db.String(80), unique=True, nullable=False)
    password = db.Column(db.String(200), nullable=False)
    state    = db.Column(db.String(50), nullable=True, default='Tamil Nadu')


class DailyUsage(db.Model):
    __tablename__ = 'daily_usage'
    id       = db.Column(db.Integer, primary_key=True)
    username = db.Column(db.String(80), nullable=False)
    date     = db.Column(db.Date, nullable=False)
    slot     = db.Column(db.String(2), nullable=False, default='AM')
    units    = db.Column(db.Float, nullable=False, default=0.0)
    notes    = db.Column(db.String(200), nullable=True, default='')


class Appliance(db.Model):
    __tablename__ = 'appliance'
    id       = db.Column(db.Integer, primary_key=True)
    username = db.Column(db.String(80), nullable=False)
    name     = db.Column(db.String(100), nullable=False)
    watts    = db.Column(db.Float, nullable=False, default=0.0)
    category = db.Column(db.String(50), nullable=True, default='Other')
    icon     = db.Column(db.String(10), nullable=True, default='🔌')


class ApplianceLog(db.Model):
    __tablename__ = 'appliance_log'
    id           = db.Column(db.Integer, primary_key=True)
    username     = db.Column(db.String(80), nullable=False)
    appliance_id = db.Column(db.Integer, nullable=False)
    date         = db.Column(db.Date, nullable=False)
    hours_used   = db.Column(db.Float, nullable=False, default=0.0)
    units_used   = db.Column(db.Float, nullable=False, default=0.0)


class BillUpload(db.Model):
    __tablename__ = 'bill_upload'
    id          = db.Column(db.Integer, primary_key=True)
    username    = db.Column(db.String(80), nullable=False)
    filename    = db.Column(db.String(200), nullable=False)
    uploaded_at = db.Column(db.DateTime, nullable=True, default=datetime.utcnow)
    bill_month  = db.Column(db.String(20), nullable=True, default='')
    notes       = db.Column(db.String(200), nullable=True, default='')


with app.app_context():
    db.create_all()

# ─────────────────────────────────────────────────────────────────────────────
# DEFAULT APPLIANCES
# ─────────────────────────────────────────────────────────────────────────────

DEFAULT_APPLIANCES = [
    ('Air Conditioner (1.5 ton)', 1500, 'Cooling',   '❄️'),
    ('Refrigerator',               150, 'Kitchen',   '🧊'),
    ('Washing Machine',            500, 'Laundry',   '🌀'),
    ('Geyser / Water Heater',     2000, 'Heating',   '🚿'),
    ('Television (LED 40")',        80, 'Entertain', '📺'),
    ('Ceiling Fan',                 75, 'Cooling',   '💨'),
    ('Tube Light / LED',            20, 'Lighting',  '💡'),
    ('Mixer / Grinder',            750, 'Kitchen',   '🥣'),
    ('Microwave Oven',            1200, 'Kitchen',   '🍱'),
    ('Iron Box',                  1000, 'Laundry',   '👔'),
    ('Computer / Laptop',          150, 'Office',    '💻'),
    ('Induction Cooktop',         2000, 'Kitchen',   '🍳'),
    ('Water Pump (0.5 HP)',        375, 'Utility',   '💧'),
    ('Room Heater',               2000, 'Heating',   '🔥'),
]


def seed_appliances(username):
    existing = Appliance.query.filter_by(username=username).first()
    if not existing:
        for name, watts, cat, icon in DEFAULT_APPLIANCES:
            db.session.add(Appliance(
                username=username, name=name,
                watts=watts, category=cat, icon=icon
            ))
        db.session.commit()


# ─────────────────────────────────────────────────────────────────────────────
# STATE TARIFFS — 5 South Indian states with correct slab logic
# Tamil Nadu : first 100 units FREE
# Others     : progressive slabs from unit 1
# ─────────────────────────────────────────────────────────────────────────────

STATE_TARIFFS = {
    'Tamil Nadu': {
        'free_units': 100, 'fixed_charge': 30,
        'slabs': [(100, 0.00), (200, 1.50), (500, 3.00), (9999, 5.75)],
        'note': 'First 100 units free | 101-200 @ ₹1.50 | 201-500 @ ₹3.00 | 500+ @ ₹5.75'
    },
    'Telangana': {
        'free_units': 0, 'fixed_charge': 30,
        'slabs': [(50, 1.45), (100, 2.60), (200, 3.50), (300, 7.00), (9999, 9.00)],
        'note': '0-50 @ ₹1.45 | 51-100 @ ₹2.60 | 101-200 @ ₹3.50 | 201-300 @ ₹7.00 | 300+ @ ₹9.00'
    },
    'Andhra Pradesh': {
        'free_units': 0, 'fixed_charge': 25,
        'slabs': [(50, 1.45), (100, 2.35), (200, 4.95), (300, 6.85), (9999, 9.00)],
        'note': '0-50 @ ₹1.45 | 51-100 @ ₹2.35 | 101-200 @ ₹4.95 | 201-300 @ ₹6.85 | 300+ @ ₹9.00'
    },
    'Karnataka': {
        'free_units': 0, 'fixed_charge': 35,
        'slabs': [(30, 3.55), (100, 5.75), (200, 7.10), (9999, 7.95)],
        'note': '0-30 @ ₹3.55 | 31-100 @ ₹5.75 | 101-200 @ ₹7.10 | 200+ @ ₹7.95'
    },
    'Kerala': {
        'free_units': 0, 'fixed_charge': 40,
        'slabs': [(50, 2.90), (100, 3.70), (150, 4.80), (200, 5.80), (9999, 6.80)],
        'note': '0-50 @ ₹2.90 | 51-100 @ ₹3.70 | 101-150 @ ₹4.80 | 151-200 @ ₹5.80 | 200+ @ ₹6.80'
    },
}


def calc_bill(units, state='Tamil Nadu'):
    t = STATE_TARIFFS.get(state, STATE_TARIFFS['Tamil Nadu'])
    if units <= 0:
        return 0.0
    free, fixed, slabs = t['free_units'], t['fixed_charge'], t['slabs']
    if units <= free:
        return round(float(fixed), 2)
    bill     = float(fixed)
    billable = units - free
    prev     = 0
    for cap, rate in slabs:
        eff   = max(0, cap - free)
        chunk = min(billable, eff) - prev
        if chunk > 0:
            bill += chunk * rate
        prev = eff
        if billable <= eff:
            break
    return round(bill, 2)


def get_rate_per_unit(state='Tamil Nadu'):
    rates = [r for _, r in STATE_TARIFFS.get(state, STATE_TARIFFS['Tamil Nadu'])['slabs'] if r > 0]
    return rates[0] if rates else 5.0


def get_slab_breakdown(units, state='Tamil Nadu'):
    t    = STATE_TARIFFS.get(state, STATE_TARIFFS['Tamil Nadu'])
    free = t['free_units']
    result = []
    if units <= 0:
        return result
    if free > 0:
        result.append({'label': f'First {free} units (free)', 'units': min(units, free), 'rate': 0, 'charge': 0})
    billable = max(0, units - free)
    if billable <= 0:
        return result
    prev = 0
    for cap, rate in t['slabs']:
        eff   = max(0, cap - free)
        chunk = min(billable, eff) - prev
        if chunk > 0:
            result.append({
                'label':  f'{int(prev + free + 1)}–{int(min(units, cap))} units',
                'units':  round(chunk, 2),
                'rate':   rate,
                'charge': round(chunk * rate, 2)
            })
        prev = eff
        if billable <= eff:
            break
    return result


# ─────────────────────────────────────────────────────────────────────────────
# ML FORECAST — linear regression, no external libraries
# ─────────────────────────────────────────────────────────────────────────────

def linear_regression_forecast(data, steps=2):
    data = [d for d in data if d is not None]
    n    = len(data)
    if n < 2:
        return [round(data[0]) if data else 0] * steps
    x   = list(range(n))
    mx  = sum(x) / n
    my  = sum(data) / n
    num = sum((x[i] - mx) * (data[i] - my) for i in range(n))
    den = sum((x[i] - mx) ** 2 for i in range(n))
    slope     = num / den if den else 0
    intercept = my - slope * mx
    return [max(0, round(intercept + slope * (n + s))) for s in range(steps)]


# ─────────────────────────────────────────────────────────────────────────────
# DB HELPERS
# ─────────────────────────────────────────────────────────────────────────────

def get_weekly_report(username):
    today = date.today()
    out   = []
    for i in range(6, -1, -1):
        d  = today - timedelta(days=i)
        am = DailyUsage.query.filter_by(username=username, date=d, slot='AM').first()
        pm = DailyUsage.query.filter_by(username=username, date=d, slot='PM').first()
        a  = round(am.units, 2) if am else 0
        p  = round(pm.units, 2) if pm else 0
        out.append({
            'date': d.strftime('%d %b'), 'day': d.strftime('%A'),
            'short_day': d.strftime('%a'), 'am': a, 'pm': p,
            'total': round(a + p, 2), 'is_today': d == today,
            'date_val': str(d)
        })
    return out


def get_monthly_report(username):
    today = date.today()
    first = today.replace(day=1)
    out   = []
    d     = first
    while d <= today:
        am = DailyUsage.query.filter_by(username=username, date=d, slot='AM').first()
        pm = DailyUsage.query.filter_by(username=username, date=d, slot='PM').first()
        a  = round(am.units, 2) if am else 0
        p  = round(pm.units, 2) if pm else 0
        out.append({
            'date': d.strftime('%d %b'), 'day': d.strftime('%A'),
            'short_day': d.strftime('%a'), 'am': a, 'pm': p,
            'total': round(a + p, 2), 'is_today': d == today,
            'date_val': str(d)
        })
        d += timedelta(days=1)
    return out


def get_monthly_totals_history(username, months=6):
    today  = date.today()
    totals = []
    for m in range(months - 1, -1, -1):
        ref  = today.replace(day=1)
        for _ in range(m):
            ref = (ref - timedelta(days=1)).replace(day=1)
        last = (ref.replace(day=28) + timedelta(days=4)).replace(day=1) - timedelta(days=1)
        rows = DailyUsage.query.filter(
            DailyUsage.username == username,
            DailyUsage.date >= ref,
            DailyUsage.date <= last
        ).all()
        totals.append(round(sum(r.units for r in rows), 1))
    return totals


def get_appliance_stats(username, state='Tamil Nadu', days=30):
    rate       = get_rate_per_unit(state)
    end_date   = date.today()
    start_date = end_date - timedelta(days=days - 1)
    appliances = Appliance.query.filter_by(username=username).all()
    stats      = []
    grand_total = 0.0

    for appl in appliances:
        logs = ApplianceLog.query.filter(
            ApplianceLog.username     == username,
            ApplianceLog.appliance_id == appl.id,
            ApplianceLog.date         >= start_date,
            ApplianceLog.date         <= end_date
        ).all()
        total_hours = round(sum(l.hours_used for l in logs), 2)
        total_units = round(sum(l.units_used for l in logs), 3)
        cost        = round(total_units * rate, 2)
        grand_total += total_units
        stats.append({
            'id': appl.id, 'name': appl.name,
            'icon': appl.icon or '🔌', 'category': appl.category or 'Other',
            'watts': appl.watts, 'total_hours': total_hours,
            'total_units': total_units, 'cost': cost,
            'daily_avg_units': round(total_units / days, 3),
        })

    for s in stats:
        s['pct'] = round((s['total_units'] / grand_total * 100) if grand_total > 0 else 0, 1)

    stats.sort(key=lambda x: x['total_units'], reverse=True)
    return stats


def allowed_file(filename):
    return '.' in filename and filename.rsplit('.', 1)[1].lower() in ALLOWED_EXTENSIONS


# ─────────────────────────────────────────────────────────────────────────────
# ROUTES
# ─────────────────────────────────────────────────────────────────────────────

@app.route('/')
def index():
    return redirect(url_for('dashboard') if 'user' in session else url_for('login'))


@app.route('/login', methods=['GET', 'POST'])
def login():
    error = None
    if request.method == 'POST':
        u    = request.form.get('username', '').strip()
        p    = request.form.get('password', '')
        user = User.query.filter_by(username=u).first()
        if user and check_password_hash(user.password, p):
            session['user']  = u
            session['state'] = user.state or 'Tamil Nadu'
            seed_appliances(u)
            return redirect(url_for('dashboard'))
        error = 'Invalid username or password.'
    return render_template('login.html', error=error)


@app.route('/register', methods=['GET', 'POST'])
def register():
    error  = None
    states = list(STATE_TARIFFS.keys())
    if request.method == 'POST':
        u = request.form.get('username', '').strip()
        p = request.form.get('password', '')
        s = request.form.get('state', 'Tamil Nadu')
        if User.query.filter_by(username=u).first():
            error = 'Username already exists.'
        else:
            db.session.add(User(username=u, password=generate_password_hash(p), state=s))
            db.session.commit()
            seed_appliances(u)
            return redirect(url_for('login'))
    return render_template('register.html', error=error, states=states)


@app.route('/logout', methods=['POST'])
def logout():
    session.clear()
    return redirect(url_for('login'))


@app.route('/save_usage', methods=['POST'])
def save_usage():
    if 'user' not in session:
        return jsonify({'error': 'Not logged in'}), 401
    data  = request.get_json()
    units = float(data.get('units', 0))
    slot  = data.get('slot', 'AM').upper()
    notes = data.get('notes', '')
    try:
        entry_date = datetime.strptime(data.get('date', str(date.today())), '%Y-%m-%d').date()
    except ValueError:
        return jsonify({'error': 'Invalid date'}), 400
    if slot not in ('AM', 'PM'):
        return jsonify({'error': 'Slot must be AM or PM'}), 400
    row = DailyUsage.query.filter_by(username=session['user'], date=entry_date, slot=slot).first()
    if row:
        row.units = units
        row.notes = notes
    else:
        db.session.add(DailyUsage(
            username=session['user'], date=entry_date,
            slot=slot, units=units, notes=notes
        ))
    db.session.commit()
    return jsonify({'status': 'saved', 'date': str(entry_date), 'slot': slot, 'units': units})


@app.route('/get_entry')
def get_entry():
    if 'user' not in session:
        return jsonify({'error': 'Not logged in'}), 401
    try:
        d = datetime.strptime(request.args.get('date', str(date.today())), '%Y-%m-%d').date()
    except ValueError:
        return jsonify({'error': 'Invalid date'}), 400
    am = DailyUsage.query.filter_by(username=session['user'], date=d, slot='AM').first()
    pm = DailyUsage.query.filter_by(username=session['user'], date=d, slot='PM').first()
    return jsonify({
        'am': am.units if am else '', 'pm': pm.units if pm else '',
        'am_notes': am.notes if am else '', 'pm_notes': pm.notes if pm else ''
    })


@app.route('/appliances', methods=['GET'])
def get_appliances():
    if 'user' not in session:
        return jsonify({'error': 'Not logged in'}), 401
    items = Appliance.query.filter_by(username=session['user']).all()
    return jsonify([{
        'id': a.id, 'name': a.name, 'watts': a.watts,
        'category': a.category, 'icon': a.icon
    } for a in items])


@app.route('/appliances/add', methods=['POST'])
def add_appliance():
    if 'user' not in session:
        return jsonify({'error': 'Not logged in'}), 401
    data = request.get_json()
    name = data.get('name', '').strip()
    if not name:
        return jsonify({'error': 'Name required'}), 400
    appl = Appliance(
        username=session['user'], name=name,
        watts=float(data.get('watts', 0)),
        category=data.get('category', 'Other'),
        icon=data.get('icon', '🔌')
    )
    db.session.add(appl)
    db.session.commit()
    return jsonify({'status': 'added', 'id': appl.id})


@app.route('/appliances/delete/<int:appl_id>', methods=['POST'])
def delete_appliance(appl_id):
    if 'user' not in session:
        return jsonify({'error': 'Not logged in'}), 401
    appl = Appliance.query.filter_by(id=appl_id, username=session['user']).first()
    if appl:
        ApplianceLog.query.filter_by(
            appliance_id=appl_id, username=session['user']
        ).delete()
        db.session.delete(appl)
        db.session.commit()
    return jsonify({'status': 'deleted'})


@app.route('/appliance_log/save', methods=['POST'])
def save_appliance_log():
    if 'user' not in session:
        return jsonify({'error': 'Not logged in'}), 401
    data         = request.get_json()
    appliance_id = int(data.get('appliance_id', 0))
    hours_used   = float(data.get('hours_used', 0))
    manual_units = data.get('units_override')
    try:
        log_date = datetime.strptime(data.get('date', str(date.today())), '%Y-%m-%d').date()
    except ValueError:
        return jsonify({'error': 'Invalid date'}), 400
    appl = Appliance.query.filter_by(id=appliance_id, username=session['user']).first()
    if not appl:
        return jsonify({'error': 'Appliance not found'}), 404
    if manual_units is not None and str(manual_units).strip() != '':
        units_used = round(float(manual_units), 4)
    else:
        units_used = round((appl.watts * hours_used) / 1000, 4)
    row = ApplianceLog.query.filter_by(
        username=session['user'], appliance_id=appliance_id, date=log_date
    ).first()
    if row:
        row.hours_used = hours_used
        row.units_used = units_used
    else:
        db.session.add(ApplianceLog(
            username=session['user'], appliance_id=appliance_id,
            date=log_date, hours_used=hours_used, units_used=units_used
        ))
    db.session.commit()
    return jsonify({'status': 'saved', 'units_used': units_used})


@app.route('/appliance_log/get')
def get_appliance_log():
    if 'user' not in session:
        return jsonify({'error': 'Not logged in'}), 401
    try:
        d = datetime.strptime(request.args.get('date', str(date.today())), '%Y-%m-%d').date()
    except ValueError:
        return jsonify({'error': 'Invalid date'}), 400
    logs = ApplianceLog.query.filter_by(username=session['user'], date=d).all()
    return jsonify({
        str(l.appliance_id): {'hours': l.hours_used, 'units': l.units_used}
        for l in logs
    })


@app.route('/appliance_stats')
def appliance_stats():
    if 'user' not in session:
        return jsonify({'error': 'Not logged in'}), 401
    user  = User.query.filter_by(username=session['user']).first()
    state = (user.state or 'Tamil Nadu') if user else 'Tamil Nadu'
    days  = int(request.args.get('days', 30))
    return jsonify(get_appliance_stats(session['user'], state=state, days=days))


@app.route('/update_state', methods=['POST'])
def update_state():
    if 'user' not in session:
        return jsonify({'error': 'Not logged in'}), 401
    state = request.get_json().get('state', 'Tamil Nadu')
    if state not in STATE_TARIFFS:
        return jsonify({'error': 'Unknown state'}), 400
    user = User.query.filter_by(username=session['user']).first()
    if user:
        user.state = state
        db.session.commit()
    session['state'] = state
    return jsonify({'status': 'updated'})


@app.route('/upload_bill', methods=['POST'])
def upload_bill():
    if 'user' not in session:
        return jsonify({'error': 'Not logged in'}), 401
    if 'bill' not in request.files:
        return jsonify({'error': 'No file'}), 400
    f = request.files['bill']
    if not f.filename or not allowed_file(f.filename):
        return jsonify({'error': 'Only PNG, JPG, JPEG, PDF allowed'}), 400
    unique_name = (
        f"{session['user']}_{datetime.now().strftime('%Y%m%d%H%M%S')}"
        f"_{secure_filename(f.filename)}"
    )
    f.save(os.path.join(app.config['UPLOAD_FOLDER'], unique_name))
    db.session.add(BillUpload(
        username=session['user'], filename=unique_name,
        bill_month=request.form.get('bill_month', ''),
        notes=request.form.get('notes', '')
    ))
    db.session.commit()
    return jsonify({
        'status': 'uploaded', 'filename': unique_name,
        'url': f'/static/uploads/{unique_name}'
    })


@app.route('/get_uploads')
def get_uploads():
    if 'user' not in session:
        return jsonify({'error': 'Not logged in'}), 401
    uploads = BillUpload.query.filter_by(
        username=session['user']
    ).order_by(BillUpload.uploaded_at.desc()).all()
    return jsonify([{
        'filename':    u.filename,
        'uploaded_at': u.uploaded_at.strftime('%d %b %Y %H:%M') if u.uploaded_at else '',
        'bill_month':  u.bill_month or '',
        'notes':       u.notes or '',
        'url':         f'/static/uploads/{u.filename}'
    } for u in uploads])


@app.route('/dashboard')
def dashboard():
    if 'user' not in session:
        return redirect(url_for('login'))

    username = session['user']
    user     = User.query.filter_by(username=username).first()
    state    = (user.state or 'Tamil Nadu') if user else 'Tamil Nadu'
    tariff   = STATE_TARIFFS.get(state, STATE_TARIFFS['Tamil Nadu'])

    weekly_report  = get_weekly_report(username)
    monthly_report = get_monthly_report(username)
    history        = get_monthly_totals_history(username, months=6)

    weekly_labels  = [r['short_day'] for r in weekly_report]
    weekly_data    = [r['total']     for r in weekly_report]
    monthly_labels = [r['date']      for r in monthly_report]
    monthly_data   = [r['total']     for r in monthly_report]

    units_this_month = round(sum(monthly_data), 1)
    bill             = calc_bill(units_this_month, state)
    breakdown        = get_slab_breakdown(units_this_month, state)
    ml_forecast      = linear_regression_forecast(history, steps=2)

    peak_val = max(weekly_data) if any(v > 0 for v in weekly_data) else 0
    peak_day = weekly_report[weekly_data.index(peak_val)]['day'] if peak_val > 0 else '--'
    avg_day  = round(units_this_month / len(monthly_data), 1) if monthly_data else 0

    appl_stats = get_appliance_stats(username, state=state, days=30)
    appliances = Appliance.query.filter_by(username=username).all()

    return render_template('dashboard.html',
        username=username, state=state,
        states=list(STATE_TARIFFS.keys()),
        tariff_note=tariff['note'],
        units=units_this_month, bill=bill,
        breakdown=breakdown,
        fixed_charge=tariff['fixed_charge'],
        free_units=tariff['free_units'],
        time=datetime.now().strftime('%d-%m-%Y %H:%M:%S'),
        weekly_report=weekly_report,
        monthly_report=monthly_report,
        weekly_labels=json.dumps(weekly_labels),
        weekly_data=json.dumps(weekly_data),
        monthly_labels=json.dumps(monthly_labels),
        monthly_data=json.dumps(monthly_data),
        ml_labels=json.dumps(['Next month', 'Month after']),
        ml_values=json.dumps(ml_forecast),
        peak_day=peak_day, peak_val=peak_val, avg_day=avg_day,
        today=str(date.today()),
        appl_stats=appl_stats,
        appliances=[{
            'id': a.id, 'name': a.name, 'watts': a.watts,
            'icon': a.icon, 'category': a.category
        } for a in appliances],
    )


if __name__ == '__main__':
    import os
    port = int(os.environ.get("PORT", 5000))
    app.run(host='0.0.0.0', port=port)