// Only return a known province label to public tracking. Never pass through
// a free-text address, even if it looks like a single city name.
const provinces = [
  ['Bangkok', 'กรุงเทพมหานคร', 'กรุงเทพฯ', 'กรุงเทพ', 'กทม', 'BKK'],
  ['Samut Prakan', 'สมุทรปราการ'], ['Nonthaburi', 'นนทบุรี'], ['Pathum Thani', 'ปทุมธานี'],
  ['Phra Nakhon Si Ayutthaya', 'พระนครศรีอยุธยา', 'อยุธยา', 'Ayutthaya'],
  ['Ang Thong', 'อ่างทอง'], ['Lop Buri', 'ลพบุรี'], ['Sing Buri', 'สิงห์บุรี'],
  ['Chai Nat', 'ชัยนาท'], ['Saraburi', 'สระบุรี'], ['Chon Buri', 'ชลบุรี'],
  ['Rayong', 'ระยอง'], ['Chanthaburi', 'จันทบุรี'], ['Trat', 'ตราด'],
  ['Chachoengsao', 'ฉะเชิงเทรา'], ['Prachin Buri', 'ปราจีนบุรี'],
  ['Nakhon Nayok', 'นครนายก'], ['Sa Kaeo', 'สระแก้ว'],
  ['Nakhon Ratchasima', 'นครราชสีมา', 'โคราช', 'Korat'], ['Buri Ram', 'บุรีรัมย์'],
  ['Surin', 'สุรินทร์'], ['Si Sa Ket', 'ศรีสะเกษ'], ['Ubon Ratchathani', 'อุบลราชธานี'],
  ['Yasothon', 'ยโสธร'], ['Chaiyaphum', 'ชัยภูมิ'], ['Amnat Charoen', 'อำนาจเจริญ'],
  ['Bueng Kan', 'บึงกาฬ'], ['Nong Bua Lam Phu', 'หนองบัวลำภู'],
  ['Khon Kaen', 'ขอนแก่น'], ['Udon Thani', 'อุดรธานี'], ['Loei', 'เลย'],
  ['Nong Khai', 'หนองคาย'], ['Maha Sarakham', 'มหาสารคาม'], ['Roi Et', 'ร้อยเอ็ด'],
  ['Kalasin', 'กาฬสินธุ์'], ['Sakon Nakhon', 'สกลนคร'], ['Nakhon Phanom', 'นครพนม'],
  ['Mukdahan', 'มุกดาหาร'], ['Chiang Mai', 'เชียงใหม่'], ['Lamphun', 'ลำพูน'],
  ['Lampang', 'ลำปาง'], ['Uttaradit', 'อุตรดิตถ์'], ['Phrae', 'แพร่'], ['Nan', 'น่าน'],
  ['Phayao', 'พะเยา'], ['Chiang Rai', 'เชียงราย'], ['Mae Hong Son', 'แม่ฮ่องสอน'],
  ['Nakhon Sawan', 'นครสวรรค์'], ['Uthai Thani', 'อุทัยธานี'],
  ['Kamphaeng Phet', 'กำแพงเพชร'], ['Tak', 'ตาก'], ['Sukhothai', 'สุโขทัย'],
  ['Phitsanulok', 'พิษณุโลก'], ['Phichit', 'พิจิตร'], ['Phetchabun', 'เพชรบูรณ์'],
  ['Ratchaburi', 'ราชบุรี'], ['Kanchanaburi', 'กาญจนบุรี'], ['Suphan Buri', 'สุพรรณบุรี'],
  ['Nakhon Pathom', 'นครปฐม'], ['Samut Sakhon', 'สมุทรสาคร'],
  ['Samut Songkhram', 'สมุทรสงคราม'], ['Phetchaburi', 'เพชรบุรี'],
  ['Prachuap Khiri Khan', 'ประจวบคีรีขันธ์'], ['Nakhon Si Thammarat', 'นครศรีธรรมราช'],
  ['Krabi', 'กระบี่'], ['Phang Nga', 'พังงา'], ['Phuket', 'ภูเก็ต'],
  ['Surat Thani', 'สุราษฎร์ธานี'], ['Ranong', 'ระนอง'], ['Chumphon', 'ชุมพร'],
  ['Songkhla', 'สงขลา'], ['Satun', 'สตูล'], ['Trang', 'ตรัง'], ['Phatthalung', 'พัทลุง'],
  ['Pattani', 'ปัตตานี'], ['Yala', 'ยะลา'], ['Narathiwat', 'นราธิวาส']
];

const labels = new Map();
for (const names of provinces) {
  for (const name of names) labels.set(name.toLowerCase().replaceAll(' ', ''), names[0]);
}

function province(address) {
  if (!address) return null;
  // Match only the end of the address, before optional postcode and country.
  const parts = address.toLowerCase().replace(/[,.\s]+$/u, '')
    .replace(/(?:thailand|ประเทศไทย)$/u, '').replace(/[,.\s]+$/u, '')
    .replace(/[0-9๐-๙]{5}$/u, '').replace(/[,.\s]+$/u, '')
    .replace(/(?:จังหวัด|จ\.)/gu, ' ').trim().split(/[\s,]+/u);
  for (let n = Math.min(5, parts.length); n > 0; n--) {
    const label = labels.get(parts.slice(-n).join(''));
    if (label) return label;
  }
  return null;
}

function publicLocations(order) {
  return {
    origin: province(order.sender_address),
    destination: order.destination_zone?.trim() || province(order.receiver_address)
  };
}

module.exports = { publicLocations };
