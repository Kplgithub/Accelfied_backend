/**
 * Indian states and union territories with the cities listed companies type most often,
 * including old and alternate spellings. A company location counts for a state when its city
 * is in the state's list, or its region (state field) matches the state's name or an alias.
 * Matching is case-insensitive and ignores surrounding spaces.
 */
export interface IndianState {
  slug: string;
  name: string;
  aliases: string[];
  cities: string[];
}

export const INDIAN_STATES: IndianState[] = [
  { slug: 'andhra-pradesh', name: 'Andhra Pradesh', aliases: ['AP'], cities: ['Visakhapatnam', 'Vizag', 'Vijayawada', 'Guntur', 'Nellore', 'Tirupati', 'Kakinada', 'Rajahmundry', 'Rajamahendravaram', 'Kurnool', 'Anantapur', 'Amaravati', 'Eluru', 'Ongole'] },
  { slug: 'arunachal-pradesh', name: 'Arunachal Pradesh', aliases: [], cities: ['Itanagar', 'Naharlagun', 'Pasighat'] },
  { slug: 'assam', name: 'Assam', aliases: [], cities: ['Guwahati', 'Dibrugarh', 'Silchar', 'Jorhat', 'Tezpur', 'Nagaon', 'Tinsukia', 'Dispur'] },
  { slug: 'bihar', name: 'Bihar', aliases: [], cities: ['Patna', 'Gaya', 'Bhagalpur', 'Muzaffarpur', 'Darbhanga', 'Purnia', 'Bihar Sharif', 'Arrah'] },
  { slug: 'chhattisgarh', name: 'Chhattisgarh', aliases: [], cities: ['Raipur', 'Bhilai', 'Bilaspur', 'Durg', 'Korba', 'Naya Raipur', 'Nava Raipur'] },
  { slug: 'goa', name: 'Goa', aliases: [], cities: ['Panaji', 'Panjim', 'Margao', 'Madgaon', 'Vasco da Gama', 'Mapusa', 'Ponda'] },
  { slug: 'gujarat', name: 'Gujarat', aliases: [], cities: ['Ahmedabad', 'Surat', 'Vadodara', 'Baroda', 'Rajkot', 'Gandhinagar', 'Bhavnagar', 'Jamnagar', 'Junagadh', 'Anand', 'Navsari', 'Vapi', 'Bharuch', 'Mehsana', 'Morbi', 'GIFT City'] },
  { slug: 'haryana', name: 'Haryana', aliases: [], cities: ['Gurugram', 'Gurgaon', 'Faridabad', 'Panipat', 'Ambala', 'Karnal', 'Hisar', 'Rohtak', 'Sonipat', 'Panchkula', 'Yamunanagar', 'Kurukshetra', 'Rewari', 'Bahadurgarh'] },
  { slug: 'himachal-pradesh', name: 'Himachal Pradesh', aliases: ['HP'], cities: ['Shimla', 'Dharamshala', 'Solan', 'Mandi', 'Manali', 'Baddi', 'Kullu'] },
  { slug: 'jharkhand', name: 'Jharkhand', aliases: [], cities: ['Ranchi', 'Jamshedpur', 'Dhanbad', 'Bokaro', 'Bokaro Steel City', 'Hazaribagh', 'Deoghar'] },
  { slug: 'karnataka', name: 'Karnataka', aliases: [], cities: ['Bengaluru', 'Bangalore', 'Mysuru', 'Mysore', 'Mangaluru', 'Mangalore', 'Hubballi', 'Hubli', 'Dharwad', 'Belagavi', 'Belgaum', 'Davanagere', 'Ballari', 'Bellary', 'Shivamogga', 'Shimoga', 'Udupi', 'Manipal', 'Tumakuru', 'Tumkur', 'Kalaburagi', 'Gulbarga'] },
  { slug: 'kerala', name: 'Kerala', aliases: [], cities: ['Kochi', 'Cochin', 'Ernakulam', 'Thiruvananthapuram', 'Trivandrum', 'Kozhikode', 'Calicut', 'Thrissur', 'Kollam', 'Kannur', 'Kottayam', 'Palakkad', 'Alappuzha', 'Alleppey', 'Malappuram', 'Kakkanad', 'Technopark'] },
  { slug: 'madhya-pradesh', name: 'Madhya Pradesh', aliases: ['MP'], cities: ['Indore', 'Bhopal', 'Jabalpur', 'Gwalior', 'Ujjain', 'Sagar', 'Ratlam', 'Satna', 'Dewas', 'Rewa'] },
  { slug: 'maharashtra', name: 'Maharashtra', aliases: [], cities: ['Mumbai', 'Bombay', 'Navi Mumbai', 'Thane', 'Pune', 'Pimpri-Chinchwad', 'Pimpri Chinchwad', 'Hinjewadi', 'Nagpur', 'Nashik', 'Nasik', 'Aurangabad', 'Chhatrapati Sambhajinagar', 'Solapur', 'Kolhapur', 'Amravati', 'Sangli', 'Jalgaon', 'Akola', 'Kalyan', 'Vasai', 'Virar', 'Panvel', 'Mira Road', 'Bhiwandi', 'Ahmednagar', 'Latur', 'Nanded'] },
  { slug: 'manipur', name: 'Manipur', aliases: [], cities: ['Imphal'] },
  { slug: 'meghalaya', name: 'Meghalaya', aliases: [], cities: ['Shillong', 'Tura'] },
  { slug: 'mizoram', name: 'Mizoram', aliases: [], cities: ['Aizawl'] },
  { slug: 'nagaland', name: 'Nagaland', aliases: [], cities: ['Kohima', 'Dimapur'] },
  { slug: 'odisha', name: 'Odisha', aliases: ['Orissa'], cities: ['Bhubaneswar', 'Cuttack', 'Rourkela', 'Berhampur', 'Brahmapur', 'Sambalpur', 'Puri', 'Balasore'] },
  { slug: 'punjab', name: 'Punjab', aliases: [], cities: ['Ludhiana', 'Amritsar', 'Jalandhar', 'Patiala', 'Bathinda', 'Mohali', 'SAS Nagar', 'Sahibzada Ajit Singh Nagar', 'Pathankot', 'Hoshiarpur', 'Zirakpur', 'Kharar', 'Phagwara'] },
  { slug: 'rajasthan', name: 'Rajasthan', aliases: [], cities: ['Jaipur', 'Jodhpur', 'Udaipur', 'Kota', 'Ajmer', 'Bikaner', 'Bhilwara', 'Alwar', 'Sikar', 'Bharatpur', 'Sri Ganganagar', 'Pali', 'Neemrana', 'Bhiwadi'] },
  { slug: 'sikkim', name: 'Sikkim', aliases: [], cities: ['Gangtok'] },
  { slug: 'tamil-nadu', name: 'Tamil Nadu', aliases: ['TN'], cities: ['Chennai', 'Madras', 'Coimbatore', 'Madurai', 'Tiruchirappalli', 'Trichy', 'Salem', 'Tirunelveli', 'Tiruppur', 'Erode', 'Vellore', 'Thoothukudi', 'Tuticorin', 'Hosur', 'Thanjavur', 'Nagercoil', 'Kanchipuram'] },
  { slug: 'telangana', name: 'Telangana', aliases: [], cities: ['Hyderabad', 'Secunderabad', 'Warangal', 'Karimnagar', 'Nizamabad', 'Khammam', 'Gachibowli', 'HITEC City', 'Hitech City'] },
  { slug: 'tripura', name: 'Tripura', aliases: [], cities: ['Agartala'] },
  { slug: 'uttar-pradesh', name: 'Uttar Pradesh', aliases: ['UP'], cities: ['Noida', 'Greater Noida', 'Ghaziabad', 'Lucknow', 'Kanpur', 'Agra', 'Varanasi', 'Prayagraj', 'Allahabad', 'Meerut', 'Bareilly', 'Aligarh', 'Moradabad', 'Gorakhpur', 'Jhansi', 'Mathura', 'Saharanpur', 'Ayodhya'] },
  { slug: 'uttarakhand', name: 'Uttarakhand', aliases: ['Uttaranchal'], cities: ['Dehradun', 'Haridwar', 'Roorkee', 'Haldwani', 'Rishikesh', 'Rudrapur', 'Nainital'] },
  { slug: 'west-bengal', name: 'West Bengal', aliases: ['WB'], cities: ['Kolkata', 'Calcutta', 'Howrah', 'Durgapur', 'Asansol', 'Siliguri', 'Salt Lake', 'Bidhannagar', 'New Town', 'Kharagpur'] },
  { slug: 'andaman-and-nicobar-islands', name: 'Andaman and Nicobar Islands', aliases: [], cities: ['Port Blair', 'Sri Vijaya Puram'] },
  { slug: 'chandigarh', name: 'Chandigarh', aliases: [], cities: ['Chandigarh'] },
  { slug: 'dadra-and-nagar-haveli-and-daman-and-diu', name: 'Dadra and Nagar Haveli and Daman and Diu', aliases: ['Daman and Diu', 'Dadra and Nagar Haveli'], cities: ['Daman', 'Diu', 'Silvassa'] },
  { slug: 'delhi', name: 'Delhi', aliases: ['NCT of Delhi', 'National Capital Territory of Delhi', 'New Delhi'], cities: ['Delhi', 'New Delhi', 'Dwarka', 'Rohini', 'Okhla'] },
  { slug: 'jammu-and-kashmir', name: 'Jammu and Kashmir', aliases: ['J&K', 'Jammu & Kashmir'], cities: ['Srinagar', 'Jammu'] },
  { slug: 'ladakh', name: 'Ladakh', aliases: [], cities: ['Leh', 'Kargil'] },
  { slug: 'lakshadweep', name: 'Lakshadweep', aliases: [], cities: ['Kavaratti'] },
  { slug: 'puducherry', name: 'Puducherry', aliases: ['Pondicherry'], cities: ['Puducherry', 'Pondicherry'] },
];

const BY_SLUG = new Map(INDIAN_STATES.map((state) => [state.slug, state]));

export function stateBySlug(slug: string): IndianState | undefined {
  return BY_SLUG.get(slug);
}

/** Lowercased city names and region names for one state, as stored after trim + lowercase. */
export function stateKeys(state: IndianState): { cities: string[]; regions: string[] } {
  return {
    cities: state.cities.map((city) => city.toLowerCase()),
    regions: [state.name, ...state.aliases].map((name) => name.toLowerCase()),
  };
}
